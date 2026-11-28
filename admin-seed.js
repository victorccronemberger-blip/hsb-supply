// Deployment provisions the explicitly requested account once. Password changes survive redeploys.
export function provisionAdmin(db, seed) {
  if (!seed) return;
  if (
    !/^[a-f0-9-]{36}$/i.test(seed.id) ||
    !/^scrypt\$32768\$8\$3\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(
      seed.passwordHash,
    )
  )
    throw Error("Cadastro administrativo de implantação inválido.");
  db.exec(
    "CREATE TABLE IF NOT EXISTS auth_migrations (id TEXT PRIMARY KEY,applied_at TEXT NOT NULL)",
  );
  const migration = "provision-admin-" + seed.id;
  if (db.prepare("SELECT 1 FROM auth_migrations WHERE id=?").get(migration))
    return;
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!db.prepare("SELECT 1 FROM users WHERE id=?").get(seed.id)) {
      const candidates = [
        "ADMIN",
        "CYARA.ADMIN",
        "ADMIN.CYARA",
        "CYARA." + seed.id.slice(0, 8).toUpperCase(),
      ];
      const matricula = candidates.find(
        (value) =>
          !db.prepare("SELECT 1 FROM users WHERE matricula=?").get(value),
      );
      if (!matricula)
        throw Error("Não foi possível reservar o acesso administrativo.");
      const now = new Date().toISOString();
      db.prepare(
        "INSERT INTO users(id,given_name,family_name,matricula,role_id,password_hash,status,is_admin,created_at,updated_at,password_changed_at) VALUES (?,?,?,?,?,?,'active',1,?,?,?)",
      ).run(
        seed.id,
        "Administração",
        "Cyara",
        matricula,
        "corporate",
        seed.passwordHash,
        now,
        now,
        now,
      );
      db.prepare(
        "INSERT INTO auth_events(at,actor_id,subject_id,action) VALUES (?,?,?,?)",
      ).run(now, seed.id, seed.id, "deployment_admin_created");
      db.prepare("DELETE FROM sessions WHERE user_id IS NULL").run();
    }
    db.prepare("INSERT INTO auth_migrations(id,applied_at) VALUES (?,?)").run(
      migration,
      new Date().toISOString(),
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
