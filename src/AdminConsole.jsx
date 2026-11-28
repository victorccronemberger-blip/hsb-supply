import React, { useEffect, useState } from "react";
import { LogOut, ArrowLeft, KeyRound, ShieldCheck } from "lucide-react";
import { api } from "./live-api.js";
import AdminPanel from "./AdminPanel.jsx";
import { MyAccount, PasswordField } from "./AccountAccess.jsx";
import "./workspace.css";
import "./miniapp.css";
import "./accounts.css";
const post = (path, body) =>
  api(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-HSB-Request": "1" },
    body: JSON.stringify(body),
  });
export default function AdminConsole() {
  const [account, setAccount] = useState(null),
    [loading, setLoading] = useState(true),
    [matricula, setMatricula] = useState(""),
    [password, setPassword] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [profile, setProfile] = useState(false);
  async function refresh() {
    try {
      const value = await (await api("/api/admin/me")).json();
      setAccount(value);
      setError("");
      return value;
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    refresh().catch(() => {});
    const expired = () => setAccount(null);
    window.addEventListener("cyara:session-expired", expired);
    return () => window.removeEventListener("cyara:session-expired", expired);
  }, []);
  async function logout() {
    await post("/api/admin/logout", {});
    setAccount(null);
    setPassword("");
    setProfile(false);
  }
  return (
    <div className="workspace-root miniapp-root private-console">
      <header className="private-header">
        <span className="logo">cyara.</span>
        {account && (
          <div>
            <button
              className="subtle-button"
              onClick={() => setProfile((v) => !v)}
            >
              <KeyRound size={17} />
              Minha senha
            </button>
            <button
              className="icon-button"
              aria-label="Sair da administração"
              onClick={logout}
            >
              <LogOut size={20} />
            </button>
          </div>
        )}
      </header>
      {loading ? (
        <div className="startup">
          <span className="loading-orbit" />
          <p>Verificando acesso…</p>
        </div>
      ) : !account ? (
        <main className="private-login account-access">
          <span className="account-shield">
            <ShieldCheck size={25} />
          </span>
          <h1>Acesso restrito</h1>
          <p className="mini-subcopy">Entre com seu usuário administrativo.</p>
          <form
            className="live-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              setBusy(true);
              setError("");
              try {
                await post("/admin/login", { matricula, password });
                await refresh();
                setPassword("");
              } catch (e) {
                setError(e.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              Usuário
              <input
                autoComplete="username"
                required
                maxLength={32}
                value={matricula}
                onChange={(e) => setMatricula(e.target.value)}
              />
            </label>
            <PasswordField
              label="Senha"
              autoComplete="current-password"
              value={password}
              onChange={setPassword}
            />
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button className="primary full" disabled={busy}>
              {busy ? "Entrando…" : "Entrar na administração"}
            </button>
          </form>
        </main>
      ) : (
        <main className="private-main">
          {account.user.mustChangePassword || profile ? (
            <>
              <button
                className="account-switch"
                onClick={() => setProfile(false)}
                disabled={account.user.mustChangePassword}
              >
                <ArrowLeft size={17} />
                Voltar ao painel
              </button>
              <MyAccount
                account={account}
                onUpdated={refresh}
                forced={account.user.mustChangePassword}
                endpoint="/api/admin/password"
              />
            </>
          ) : (
            <>
              <div className="workspace-heading">
                <div className="page-title">
                  <h1>Administração</h1>
                  <p className="mini-last-change">
                    Cadastros, acessos e recuperação de senhas
                  </p>
                </div>
              </div>
              <AdminPanel currentUser={account.user} onUpdated={refresh} />
            </>
          )}
        </main>
      )}
    </div>
  );
}
