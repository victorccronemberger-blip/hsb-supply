import React, { useState, useEffect, useRef } from "react";
import {
  Search,
  ChevronRight,
  ArrowLeft,
  ShieldCheck,
  Users,
  Check,
  RefreshCw,
} from "lucide-react";
import { api, displayTime } from "./live-api.js";
const labels = {
  pending: "Aguardando aprovação",
  active: "Ativo",
  rejected: "Rejeitado",
  disabled: "Suspenso",
};
const post = (path, body) =>
  api(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-HSB-Request": "1" },
    body: JSON.stringify(body),
  });
export default function AdminPanel({ currentUser, onUpdated }) {
  const [tab, setTab] = useState("users"),
    [query, setQuery] = useState(""),
    [status, setStatus] = useState("pending"),
    [users, setUsers] = useState([]),
    [total, setTotal] = useState(0),
    [offset, setOffset] = useState(0),
    [roles, setRoles] = useState([]),
    [permissions, setPermissions] = useState([]),
    [selected, setSelected] = useState(null),
    [draft, setDraft] = useState(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  const [resetConfirm, setResetConfirm] = useState(false),
    [temporary, setTemporary] = useState(null),
    [copied, setCopied] = useState(false);
  useEffect(() => {
    setResetConfirm(false);
    setTemporary(null);
    setCopied(false);
  }, [selected?.user.id]);
  const lock = useRef(false),
    requestId = useRef(0);
  async function load() {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const [list, config] = await Promise.all([
        api(
          "/api/admin/users?" +
            new URLSearchParams({ q: query, status, offset: String(offset) }),
        ).then((r) => r.json()),
        api("/api/admin/roles").then((r) => r.json()),
      ]);
      if (id !== requestId.current) return;
      setUsers(list.users);
      setTotal(list.total);
      setRoles(config.roles);
      setPermissions(config.permissions);
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }
  useEffect(() => {
    const timer = setTimeout(load, 200);
    return () => clearTimeout(timer);
  }, [query, status, offset]);
  async function choose(user) {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const detail = await (await api("/api/admin/users/" + user.id)).json();
      setSelected(detail);
      setDraft({
        version: detail.user.version,
        status:
          detail.user.status === "pending" ? "active" : detail.user.status,
        cargo: detail.user.cargo,
        isAdmin: detail.user.isAdmin,
        overrides: { ...detail.overrides },
      });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function saveUser(e) {
    e.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await (
        await post("/api/admin/users/" + selected.user.id, draft)
      ).json();
      setSelected(result);
      setDraft((d) => ({ ...d, version: result.user.version }));
      setNotice("Cadastro e permissões atualizados.");
      await load();
      await onUpdated();
    } catch (e) {
      setError(e.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function saveRole(role) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await (
        await post("/api/admin/roles/" + role.id, {
          version: role.version,
          permissions: role.permissions,
        })
      ).json();
      setRoles((rows) =>
        rows.map((r) =>
          r.id === role.id ? { ...r, version: result.version } : r,
        ),
      );
      setNotice("Permissões de " + role.label + " atualizadas.");
      await onUpdated();
    } catch (e) {
      setError(e.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function resetPassword() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await (
        await post("/api/admin/users/" + selected.user.id + "/reset-password", {
          version: selected.user.version,
        })
      ).json();
      setSelected({
        user: result.user,
        permissions: result.permissions,
        overrides: result.overrides,
      });
      setDraft((d) => ({ ...d, version: result.user.version }));
      setTemporary({
        password: result.temporaryPassword,
        expiresAt: result.expiresAt,
      });
      setResetConfirm(false);
      setCopied(false);
      setNotice(
        "Senha redefinida. As sessões do funcionário foram encerradas.",
      );
    } catch (e) {
      setError(e.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const role = roles.find((r) => r.id === draft?.cargo);
  function navigateTabs(event) {
    const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
    if (!keys.includes(event.key) || event.target.getAttribute("role") !== "tab") return;
    event.preventDefault();
    const next = event.key === "Home" ? "users" : event.key === "End" ? "roles" :
      tab === "users" ? "roles" : "users";
    const index = next === "users" ? 0 : 1;
    const target = event.currentTarget.querySelectorAll('[role="tab"]')[index];
    target?.click();
    target?.focus();
  }
  return (
    <section className="admin-panel">
      <div className="admin-tabs" role="tablist" aria-label="Administração" onKeyDown={navigateTabs}>
        <button
          role="tab"
          aria-selected={tab === "users"}
          tabIndex={tab === "users" ? 0 : -1}
          onClick={() => {
            setTab("users");
            setSelected(null);
          }}
        >
          <Users size={17} />
          Cadastros
        </button>
        <button
          role="tab"
          aria-selected={tab === "roles"}
          tabIndex={tab === "roles" ? 0 : -1}
          onClick={() => {
            setTab("roles");
            setSelected(null);
          }}
        >
          <ShieldCheck size={17} />
          Permissões por cargo
        </button>
      </div>
      {error && (
        <div className="form-error" role="alert">
          {error}
          <button
            className="subtle-button"
            onClick={() => (selected ? choose(selected.user) : load())}
          >
            Atualizar dados
          </button>
        </div>
      )}
      {notice && (
        <div className="account-success" role="status">
          <Check size={18} />
          {notice}
        </div>
      )}
      {tab === "users" ? (
        selected && draft ? (
          <div className="admin-user-detail">
            <button
              className="account-switch"
              onClick={() => {
                setSelected(null);
                setNotice("");
              }}
            >
              <ArrowLeft size={16} />
              Voltar aos cadastros
            </button>
            <h2>
              {selected.user.nome} {selected.user.sobrenome}
            </h2>
            <p className="mini-subcopy">
              Matrícula {selected.user.matricula} ·{" "}
              {labels[selected.user.status]}
            </p>
            <p className="mini-subcopy">
              Cadastro em {displayTime(selected.user.createdAt)}
            </p>
            <form className="live-form" onSubmit={saveUser}>
              <fieldset disabled={busy} className="account-fieldset">
                <div className="account-name-grid">
                  <label>
                    Situação
                    <select
                      aria-label="Situação"
                      value={draft.status}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          status: e.target.value,
                          isAdmin:
                            e.target.value === "active" ? draft.isAdmin : false,
                        })
                      }
                    >
                      {Object.entries(labels).map(([id, label]) => (
                        <option value={id} key={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Cargo
                    <select
                      aria-label="Cargo"
                      value={draft.cargo}
                      onChange={(e) =>
                        setDraft({ ...draft, cargo: e.target.value })
                      }
                    >
                      {roles.map((role) => (
                        <option key={role.id} value={role.id}>
                          {role.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="admin-checkbox">
                  <input
                    type="checkbox"
                    checked={draft.isAdmin}
                    disabled={
                      selected.user.id === currentUser.id ||
                      draft.status !== "active"
                    }
                    onChange={(e) =>
                      setDraft({ ...draft, isAdmin: e.target.checked })
                    }
                  />
                  <span>
                    Acesso ao painel administrativo
                    <small>
                      Administradores podem aprovar usuários e gerenciar todos
                      os acessos.
                    </small>
                  </span>
                </label>
                <h3>Exceções para este funcionário</h3>
                <p className="mini-subcopy">
                  Herdar mantém a regra do cargo. Permitir ou negar vale somente
                  para este funcionário.
                </p>
                {draft.isAdmin ? (
                  <p className="admin-policy-note">
                    Administradores mantêm acesso completo, independentemente
                    das regras do cargo.
                  </p>
                ) : (
                  <div className="permission-grid">
                    {permissions.map((permission) => (
                      <label className="permission-row" key={permission.id}>
                        <span>
                          {permission.label}
                          <small>
                            Regra do cargo:{" "}
                            {role?.permissions[permission.id]
                              ? "permitido"
                              : "negado"}
                          </small>
                        </span>
                        <select
                          aria-label={permission.label}
                          value={
                            Object.hasOwn(draft.overrides, permission.id)
                              ? String(draft.overrides[permission.id])
                              : "inherit"
                          }
                          onChange={(e) => {
                            const overrides = { ...draft.overrides };
                            if (e.target.value === "inherit")
                              delete overrides[permission.id];
                            else
                              overrides[permission.id] =
                                e.target.value === "true";
                            setDraft({ ...draft, overrides });
                          }}
                        >
                          <option value="inherit">Herdar do cargo</option>
                          <option value="true">Permitir</option>
                          <option value="false">Negar</option>
                        </select>
                      </label>
                    ))}
                  </div>
                )}
                <button className="primary" disabled={busy}>
                  {busy
                    ? "Salvando…"
                    : selected.user.status === "pending" &&
                        draft.status === "active"
                      ? "Aprovar cadastro"
                      : "Salvar cadastro e acessos"}
                </button>
              </fieldset>
            </form>
            <section className="admin-password-reset">
              <h3>Recuperação de acesso</h3>
              <p className="mini-subcopy">
                O reset gera uma senha temporária e encerra todas as sessões
                deste funcionário. A aprovação e as permissões permanecem
                iguais.
              </p>
              {selected.user.id === currentUser.id ? (
                <p className="mini-subcopy">
                  Para sua própria conta, use Minha senha no cabeçalho.
                </p>
              ) : temporary ? (
                <div className="temporary-password">
                  <h4>Senha temporária gerada</h4>
                  <p>
                    Copie agora. Esta senha é exibida somente neste momento.
                  </p>
                  <label>
                    Senha temporária
                    <input
                      readOnly
                      value={temporary.password}
                      onFocus={(e) => e.target.select()}
                    />
                  </label>
                  <p>
                    Válida até {displayTime(temporary.expiresAt)}. A troca será
                    obrigatória antes de acessar o estoque.
                  </p>
                  <div>
                    <button
                      className="primary"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(
                            temporary.password,
                          );
                          setCopied(true);
                        } catch {
                          setError("Selecione a senha e copie manualmente.");
                        }
                      }}
                    >
                      {copied ? "Copiada" : "Copiar senha temporária"}
                    </button>
                    <button
                      className="subtle-button"
                      onClick={() => setTemporary(null)}
                    >
                      Fechar senha
                    </button>
                  </div>
                </div>
              ) : resetConfirm ? (
                <div className="reset-confirmation">
                  <p>
                    Confirmar reset de senha de{" "}
                    <strong>
                      {selected.user.nome} {selected.user.sobrenome}
                    </strong>
                    ?
                  </p>
                  <div>
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={resetPassword}
                    >
                      {busy ? "Redefinindo…" : "Gerar senha temporária"}
                    </button>
                    <button
                      className="subtle-button"
                      disabled={busy}
                      onClick={() => setResetConfirm(false)}
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  className="subtle-button"
                  disabled={busy}
                  onClick={() => setResetConfirm(true)}
                >
                  Redefinir senha
                </button>
              )}
            </section>
          </div>
        ) : (
          <>
            <div className="admin-tools">
              <label className="mini-search">
                <Search size={18} />
                <input
                  type="search"
                  aria-label="Buscar funcionário"
                  placeholder="Nome ou matrícula"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setOffset(0);
                  }}
                />
              </label>
              <label className="sr-only" htmlFor="staff-status">
                Filtrar situação
              </label>
              <select
                id="staff-status"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setOffset(0);
                }}
              >
                <option value="">Todos os cadastros</option>
                {Object.entries(labels).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <p className="mini-subcopy">
              {total} {total === 1 ? "cadastro" : "cadastros"}
            </p>
            {loading ? (
              <p role="status" className="mini-subcopy">
                Carregando cadastros…
              </p>
            ) : !users.length ? (
              <div className="admin-empty">
                <Users size={36} />
                <h3>{query.trim() ? "Nenhum cadastro encontrado" : status === "pending" ? "Nenhum cadastro aguardando aprovação" : "Nenhum cadastro nesta situação"}</h3>
                <p>{query.trim() ? "Confira o nome ou a matrícula e tente novamente." : status === "pending" ? "Novas solicitações de acesso aparecerão aqui." : "Escolha outra situação para consultar os cadastros."}</p>
                {(status || query) && (
                  <button type="button" className="subtle-button"
                    onClick={() => { setStatus(""); setQuery(""); setOffset(0); }}>
                    Ver todos os cadastros
                  </button>
                )}
              </div>
            ) : (
              <div className="admin-user-list">
                {users.map((user) => (
                  <button
                    key={user.id}
                    onClick={() => choose(user)}
                    disabled={busy}
                  >
                    <span className="staff-initials">
                      {user.nome[0]}
                      {user.sobrenome[0]}
                    </span>
                    <span>
                      <b>
                        {user.nome} {user.sobrenome}
                      </b>
                      <small>
                        {user.matricula} · {user.cargoNome}
                      </small>
                      <em className={"staff-state " + user.status}>
                        {labels[user.status]}
                        {user.isAdmin ? " · Administrador" : ""}
                      </em>
                    </span>
                    <ChevronRight size={18} />
                  </button>
                ))}
              </div>
            )}
            {total > 50 && (
            <div className="admin-pagination">
              <button
                className="subtle-button"
                disabled={offset === 0 || loading}
                onClick={() => setOffset((n) => Math.max(0, n - 50))}
              >
                Anterior
              </button>
              <span>
                {total ? offset + 1 : 0}–{Math.min(offset + 50, total)} de{" "}
                {total}
              </span>
              <button
                className="subtle-button"
                disabled={offset + 50 >= total || loading}
                onClick={() => setOffset((n) => n + 50)}
              >
                Próximos
              </button>
            </div>
            )}
          </>
        )
      ) : (
        <>
          <p className="admin-policy-note">
            Os cinco cargos começam com os mesmos acessos. Defina aqui a
            política da empresa. Exceções individuais têm prioridade sobre a
            regra do cargo; administradores mantêm acesso completo.
          </p>
          <div className="role-permission-list">
            {roles.map((role) => (
              <section className="role-permission-card" key={role.id}>
                <h2>{role.label}</h2>
                {permissions.map((permission) => (
                  <label className="admin-checkbox" key={permission.id}>
                    <input
                      type="checkbox"
                      checked={role.permissions[permission.id]}
                      disabled={busy}
                      onChange={(e) =>
                        setRoles((rows) =>
                          rows.map((r) =>
                            r.id === role.id
                              ? {
                                  ...r,
                                  permissions: {
                                    ...r.permissions,
                                    [permission.id]: e.target.checked,
                                  },
                                }
                              : r,
                          ),
                        )
                      }
                    />
                    <span>{permission.label}</span>
                  </label>
                ))}
                <button
                  className="subtle-button"
                  disabled={busy}
                  onClick={() => saveRole(role)}
                >
                  Salvar regras do cargo
                </button>
              </section>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
