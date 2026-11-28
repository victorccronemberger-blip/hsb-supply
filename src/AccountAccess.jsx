import React, { useState, useEffect, useRef, useId } from "react";
import { Eye, EyeOff, ArrowLeft, Check, ShieldCheck } from "lucide-react";
import { api } from "./live-api.js";

export function PasswordField({
  label,
  value,
  onChange,
  autoComplete = "new-password",
  minLength,
  disabled = false,
  hint,
}) {
  const [visible, setVisible] = useState(false),
    id = useId();
  return (
    <div className="account-field">
      <label htmlFor={id}>{label}</label>
      <span className="password-control">
        <input
          id={id}
          type={visible ? "text" : "password"}
          required
          minLength={minLength}
          maxLength={128}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          aria-describedby={hint ? id + "-hint" : undefined}
        />
        <button
          type="button"
          className="icon-button"
          aria-label={(visible ? "Ocultar " : "Mostrar ") + label.toLowerCase()}
          onClick={() => setVisible((v) => !v)}
        >
          {visible ? <EyeOff size={19} /> : <Eye size={19} />}
        </button>
      </span>
      {hint && <small id={id + "-hint"}>{hint}</small>}
    </div>
  );
}
export default function AccountAccess({ onLogin, embedded = false }) {
  const [config, setConfig] = useState(null),
    [mode, setMode] = useState("login"),
    [data, setData] = useState({
      nome: "",
      sobrenome: "",
      cargo: "",
      matricula: "",
      password: "",
      confirm: "",
      bootstrapPassword: "",
    }),
    [error, setError] = useState(""),
    [fields, setFields] = useState({}),
    [busy, setBusy] = useState(false),
    [success, setSuccess] = useState("");
  const lock = useRef(false),
    form = useRef(null);
  useEffect(() => {
    api("/api/auth/config")
      .then((r) => r.json())
      .then(setConfig)
      .catch((e) => setError(e.message));
  }, []);
  const change = (key) => (value) => {
    setData((d) => ({ ...d, [key]: value }));
    setFields((f) => ({ ...f, [key]: undefined }));
  };
  const register = mode === "register",
    first = false;
  const switchMode = (next) => {
    setMode(next);
    setError("");
    setFields({});
    setData((d) => ({
      ...d,
      password: "",
      confirm: "",
      bootstrapPassword: "",
    }));
  };
  async function submit(e) {
    e.preventDefault();
    if (lock.current) return;
    setError("");
    setFields({});
    if (register && data.password !== data.confirm) {
      setError("As senhas não coincidem.");
      setFields({ confirm: "Confirme a mesma senha." });
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      if (register) {
        const { confirm, ...body } = data;
        const result = await (
          await api("/register", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-HSB-Request": "1",
            },
            body: JSON.stringify(body),
          })
        ).json();
        if (result.signedIn) {
          await onLogin();
          return;
        }
        setSuccess(
          "Cadastro recebido. A administração vai avaliar sua solicitação. O acesso será liberado após a aprovação.",
        );
        setData((d) => ({
          ...d,
          password: "",
          confirm: "",
          bootstrapPassword: "",
        }));
        setMode("login");
      } else {
        await api("/login", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-HSB-Request": "1" },
          body: JSON.stringify({
            matricula: data.matricula,
            password: data.password,
          }),
        });
        await onLogin();
      }
    } catch (e) {
      setError(e.message);
      setFields(e.fields || {});
      requestAnimationFrame(() =>
        form.current?.querySelector('[aria-invalid="true"]')?.focus(),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const textField = (name, label, autoComplete, maxLength) => (
    <label className="account-field">
      {label}
      <input
        name={name}
        autoComplete={autoComplete}
        maxLength={maxLength}
        required
        value={data[name]}
        onChange={(e) => change(name)(e.target.value)}
        aria-invalid={!!fields[name]}
        aria-describedby={fields[name] ? name + "-error" : undefined}
      />
      {fields[name] && (
        <small id={name + "-error"} className="field-error">
          {fields[name]}
        </small>
      )}
    </label>
  );
  return (
    <section className={"account-access " + (register ? "registration" : "")}>
      <div className="account-intro">
        <span className="account-shield">
          <ShieldCheck size={25} />
        </span>
        <h1>
          {register
            ? first
              ? "Primeiro administrador"
              : "Criar seu acesso"
            : "Bem-vindo ao Cyara"}
        </h1>
        <p>
          {register
            ? first
              ? "Use a chave atual da empresa para iniciar a administração."
              : "Preencha seus dados. O acesso depende da aprovação da administração."
            : "Entre com sua matrícula e senha individual."}
        </p>
      </div>
      {success && (
        <div className="account-success" role="status">
          <Check size={19} />
          <span>{success}</span>
        </div>
      )}
      <form ref={form} className="live-form account-form" onSubmit={submit}>
        {register && (
          <>
            <div className="account-name-grid">
              {textField("nome", "Nome", "given-name", 60)}
              {textField("sobrenome", "Sobrenome", "family-name", 100)}
            </div>
            <label className="account-field">
              Cargo
              <select
                aria-label="Cargo"
                required
                value={data.cargo}
                onChange={(e) => change("cargo")(e.target.value)}
                aria-invalid={!!fields.cargo}
              >
                <option value="">Selecione seu cargo</option>
                {config?.roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.label}
                  </option>
                ))}
              </select>
              {fields.cargo && (
                <small className="field-error">{fields.cargo}</small>
              )}
            </label>
          </>
        )}
        {textField("matricula", "Matrícula", "username", 32)}
        <PasswordField
          label="Senha"
          value={data.password}
          onChange={change("password")}
          autoComplete={register ? "new-password" : "current-password"}
          minLength={register ? config?.passwordMinLength : undefined}
          hint={
            register
              ? "Use de 15 a 128 caracteres. Uma frase é mais fácil de lembrar."
              : undefined
          }
        />
        {fields.password && <p className="field-error">{fields.password}</p>}
        {register && (
          <>
            <PasswordField
              label="Confirmar senha"
              value={data.confirm}
              onChange={change("confirm")}
            />
            {fields.confirm && <p className="field-error">{fields.confirm}</p>}
            {first && (
              <PasswordField
                label="Chave de implantação"
                value={data.bootstrapPassword}
                onChange={change("bootstrapPassword")}
                autoComplete="off"
                hint="Senha utilizada anteriormente para entrar no sistema."
              />
            )}
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="primary full" disabled={busy || !config}>
          {busy
            ? register
              ? "Enviando cadastro…"
              : "Entrando…"
            : register
              ? first
                ? "Criar administrador e entrar"
                : "Solicitar cadastro"
              : "Entrar no Cyara"}
        </button>
      </form>
      <button
        className="account-switch"
        type="button"
        onClick={() => switchMode(register ? "login" : "register")}
        disabled={busy}
      >
        {register ? (
          <>
            <ArrowLeft size={16} />
            Voltar para entrar
          </>
        ) : first ? (
          "Iniciar cadastro do administrador"
        ) : (
          "Ainda não tem acesso? Solicitar cadastro"
        )}
      </button>
    </section>
  );
}
export function MyAccount({
  account,
  onUpdated,
  forced = false,
  endpoint = "/api/me/password",
}) {
  const [current, setCurrent] = useState(""),
    [next, setNext] = useState(""),
    [confirm, setConfirm] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    lock = useRef(false);
  const user = account.user;
  if (!user) return <AccountAccess onLogin={onUpdated} embedded />;
  return (
    <section className="account-profile">
      <div className="profile-monogram">
        {user.nome[0]}
        {user.sobrenome[0]}
      </div>
      <h2>
        {user.nome} {user.sobrenome}
      </h2>
      <p>
        {user.cargoNome} · Matrícula {user.matricula}
      </p>
      {forced && (
        <p className="admin-policy-note">
          Sua senha foi redefinida. Defina uma nova senha para liberar o acesso.
        </p>
      )}
      <form
        className="live-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (lock.current) return;
          setError("");
          setNotice("");
          if (next !== confirm) {
            setError("As senhas não coincidem.");
            return;
          }
          lock.current = true;
          setBusy(true);
          try {
            await api(endpoint, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-HSB-Request": "1",
              },
              body: JSON.stringify({
                currentPassword: current,
                newPassword: next,
              }),
            });
            setCurrent("");
            setNext("");
            setConfirm("");
            setNotice(
              "Senha alterada. As outras sessões da sua conta foram encerradas.",
            );
            await onUpdated();
          } catch (e) {
            setError(e.message);
          } finally {
            lock.current = false;
            setBusy(false);
          }
        }}
      >
        <h3>{forced ? "Defina sua nova senha" : "Alterar sua senha"}</h3>
        <PasswordField
          label="Senha atual"
          value={current}
          onChange={setCurrent}
          autoComplete="current-password"
        />
        <PasswordField
          label="Nova senha"
          value={next}
          onChange={setNext}
          minLength={15}
          hint="De 15 a 128 caracteres."
        />
        <PasswordField
          label="Confirmar nova senha"
          value={confirm}
          onChange={setConfirm}
        />
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="account-success">
            {notice}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {busy ? "Alterando…" : "Alterar senha"}
        </button>
      </form>
    </section>
  );
}
