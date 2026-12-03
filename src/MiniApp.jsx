import React, { useState, useEffect, useMemo, useRef } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  LayoutGrid,
  Package,
  ScanLine,
  Plus,
  MoreHorizontal,
  Search,
  X,
  Check,
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  ArrowDownToLine,
  ClipboardCheck,
  History,
  FileSpreadsheet,
  Mail,
  SlidersHorizontal,
  Download,
  LogOut,
  WifiOff,
  RefreshCw,
  ShieldCheck,
  NotebookPen,
  ListChecks,
} from "lucide-react";
import { MotionConfig } from "motion/react";
import VisualDashboard, { SupplyGlyph } from "./VisualDashboard.jsx";
import {
  api,
  loadState,
  materialRows,
  currentReceipts,
  activityRows,
  displayTime,
  today,
} from "./live-api.js";
import "./workspace.css";
import "./miniapp.css";
import InstallUpdate from "./InstallUpdate.jsx";
import AccountAccess, { MyAccount } from "./AccountAccess.jsx";
import "./accounts.css";

const modules = {
  conference: ["Conferência", ClipboardCheck, "Importe o espelho do dia e registre o que chegou."],
  import: ["Espelho já conferido", FileSpreadsheet, "Importe uma planilha com as quantidades já preenchidas."],
  receipts: ["Histórico de recebimentos", ArrowDownToLine, "Consulte as manobras e as quantidades recebidas."],
  inventory: ["Cadastro de materiais", NotebookPen, "Consulte códigos, saldos e parâmetros de consumo."],
  stocktake: ["Inventário físico", ClipboardCheck, "Registre a contagem e confira as divergências de estoque."],
  attention: ["Atenção", ListChecks, "Acompanhe os materiais que precisam de revisão nas próximas manobras."],
  batch: ["Atualizar materiais em lote", SlidersHorizontal, "Registre saldos finais de vários códigos de uma vez."],
  critical: ["Lista crítica", Package, "Veja os itens abaixo da meta de estoque."],
  validation: ["Validação preventiva", ClipboardCheck, "Localize itens que precisam de nova conferência."],
  email: ["Relatório NS", Mail, "Prepare as faltas, os atendimentos parciais e a lista crítica."],
  reports: ["Relatórios Excel", Download, "Exporte o estoque, os recebimentos e os indicadores."],
  audit: ["Histórico de alterações", History, "Rastreie o que mudou no sistema e quando."],
  settings: ["Configurações e backup", ShieldCheck, "Revise os parâmetros ou exporte uma cópia do estoque."],
};
const moduleGroups = [
  ["Recebimento", ["conference", "import", "receipts"]],
  ["Estoque", ["stocktake", "attention", "inventory", "batch", "critical", "validation"]],
  ["Relatórios", ["email", "reports", "audit"]],
  ["Sistema", ["settings"]],
];
function ModuleMenu({ canOpen, navigate }) {
  const [query, setQuery] = useState("");
  const term = normalize(query).trim();
  const groups = moduleGroups.map(([label, names]) => [
    label,
    names.filter((name) => canOpen(name) &&
      normalize([label, modules[name][0], modules[name][2]].join(" ")).includes(term)),
  ]).filter(([, names]) => names.length > 0);
  return (
    <>
      <label className="module-search">
        Buscar função
        <input type="search" placeholder="Ex.: espelho, estoque, relatório" value={query}
          onChange={(e) => setQuery(e.target.value)} />
      </label>
      {groups.length === 0 && <p role="status">Nenhuma função encontrada. Tente outro termo.</p>}
      {groups.map(([label, names]) => (
        <section className="module-menu-group" key={label} aria-label={label}>
          <h3>{label}</h3>
          {names.map((name) => {
            const [title, Icon, description] = modules[name];
            return (
              <button key={name} onClick={() => navigate(moduleRoute(name))}>
                <span><Icon size={21} /></span>
                <div><b>{title}</b><small>{description}</small></div>
                <ChevronRight size={16} />
              </button>
            );
          })}
        </section>
      ))}
    </>
  );
}
const modes = {
  entry: "Entrada física (+)",
  "physical-count": "Contagem física",
  withdrawal: "Saída física (−)",
};
const fmt = (n) =>
  Number.isFinite(n)
    ? n.toLocaleString("pt-BR", { maximumFractionDigits: 2 })
    : "—";
const normalize = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const moduleRoute = (name) => name === "receipts" ? "receipts" : "module/" + name;
function Workday({ snapshot, can, navigate }) {
  const [drafts, setDrafts] = useState(null);
  const canConference = can("receipts.import");
  const date = today();
  useEffect(() => {
    if (!canConference) return;
    const controller = new AbortController();
    api("/api/conference-drafts", { signal: controller.signal })
      .then((response) => response.json())
      .then(({ drafts }) => setDrafts(drafts))
      .catch(() => {});
    return () => controller.abort();
  }, [canConference, snapshot.account.user?.id]);
  const pdf = snapshot.state.audit.findLast((event) =>
    event.action === "Importação diária de saldo sistêmico" && event.detail.startsWith(date + " "));
  const receipts = snapshot.state.receipts.filter((row) => row.conference);
  const completed = new Set(receipts.filter((row) => row.day === date).map((row) => row.event || "principal"));
  const registered = new Set(receipts.map((row) => row.day + "|" + (row.event || "principal")));
  const pending = drafts?.filter((draft) => !registered.has(draft.day + "|" + draft.event)).length;
  const latest = receipts[receipts.length - 1];
  const attention = snapshot.state.attention?.filter((entry) => !entry.done).length ?? 0;
  const cards = [
    [FileSpreadsheet, "Saldo sistêmico", pdf ? "PDF de hoje gravado · " + displayTime(pdf.at) : "PDF de hoje pendente",
      can("inventory.write") ? "module/reports" : null],
    [ClipboardCheck, "Conferência física", [
      pending == null ? null : pending + (pending === 1 ? " rascunho" : " rascunhos"),
      completed.size + (completed.size === 1 ? " concluída hoje" : " concluídas hoje"),
    ].filter(Boolean).join(" · "), canConference ? "module/conference" : null],
    [Mail, "Relatório NS", latest ? "Última conferência · " + displayTime(latest.loaded) : "Aguardando uma conferência",
      latest ? "module/email/latest" : "module/email"],
    [ListChecks, "Atenção", attention === 1 ? "1 material pendente" : attention + " materiais pendentes", "module/attention"],
  ];
  return (
    <section className="mini-workday" aria-labelledby="workday-heading">
      <h2 id="workday-heading">Operação do dia</h2>
      <div className="mini-workday-grid">
        {cards.map(([Icon, title, detail, route]) => {
          const content = <><Icon size={19} aria-hidden="true" /><span><strong>{title}</strong><small>{detail}</small></span>
            {route && <ChevronRight size={16} aria-hidden="true" />}</>;
          return route
            ? <button type="button" key={title} onClick={() => navigate(route)}>{content}</button>
            : <div key={title}>{content}</div>;
        })}
      </div>
    </section>
  );
}
const routeNow = () => {
  const route = location.hash.slice(1);
  return route === "module/receipts" ? "receipts" : route || "home";
};
function Logo() {
  return (
    <span className="logo">
      <span className="logo-symbol" aria-hidden="true">
        <i />
        <i />
      </span>
      cyara<span className="logo-period">.</span>
    </span>
  );
}
export default function MiniApp() {
  const [snapshot, setSnapshot] = useState(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [route, setRoute] = useState(routeNow),
    [menu, setMenu] = useState(false),
    [online, setOnline] = useState(navigator.onLine),
    [search, setSearch] = useState(""),
    [historySearch, setHistorySearch] = useState(""),
    [limit, setLimit] = useState(30),
    [filter, setFilter] = useState("Todos"),
    [pick, setPick] = useState(null),
    [camera, setCamera] = useState(false),
    [cameraStatus, setCameraStatus] = useState(""),
    [cameraCandidates, setCameraCandidates] = useState([]),
    [editor, setEditor] = useState(null),
    [amount, setAmount] = useState(""),
    [day, setDay] = useState(today),
    [saving, setSaving] = useState(false),
    [notice, setNotice] = useState(""),
    [install, setInstall] = useState(null),
    [installHelp, setInstallHelp] = useState(false),
    [pending, setPending] = useState(null);
  const photoRequest = useRef(0);
  useEffect(() => {
    if (!camera) {
      photoRequest.current++;
      setCameraCandidates([]);
      setCameraStatus("");
    }
  }, [camera]);
  const savingRef = useRef(false),
    requestVersion = useRef(0);
  const [authRequired, setAuthRequired] = useState(false);
  const activeOwner = useRef(null);
  const pendingKey = () =>
    "cyara:pending-movement:" + (snapshot?.account?.user?.id || "bootstrap");
  const can = (key) =>
    !!snapshot?.account?.bootstrap || !!snapshot?.account?.permissions?.[key];
  const modulePermission = (name) =>
    ["import", "conference"].includes(name)
      ? "receipts.import"
      : name === "batch"
        ? "inventory.write"
        : "inventory.read";
  useEffect(() => {
    const owner = snapshot ? snapshot.account.user?.id || "bootstrap" : null;
    if (owner === activeOwner.current) return;
    activeOwner.current = owner;
    setPending(null);
    setEditor(null);
    setPick(null);
    setCamera(false);
    setMenu(false);
    setNotice("");
    if (owner)
      try {
        setPending(
          JSON.parse(sessionStorage.getItem("cyara:pending-movement:" + owner)),
        );
      } catch {}
  }, [snapshot?.account?.user?.id, Boolean(snapshot)]);
  async function refresh() {
    const version = ++requestVersion.current;
    try {
      const fresh = await loadState();
      if (version === requestVersion.current) {
        setSnapshot(fresh);
        setError("");
        setAuthRequired(false);
      }
      return fresh;
    } catch (e) {
      setError(e.message);
      throw e;
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    refresh().catch(() => {});
    const interval = setInterval(() => {
      if (!document.hidden && !savingRef.current) refresh().catch(() => {});
    }, 45000);
    const visible = () => {
      if (!document.hidden && !savingRef.current) refresh().catch(() => {});
    };
    const net = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) visible();
    };
    const hash = () => {
      setRoute(routeNow());
      setSearch("");
      setLimit(30);
    };
    const installed = () => setInstall(null),
      beforeInstall = (e) => {
        e.preventDefault();
        setInstall(e);
      };
    const message = (e) => {
      if (e.origin === location.origin && e.data?.type === "cyara:state-saved")
        refresh().catch(() => {});
    };
    window.addEventListener("hashchange", hash);
    window.addEventListener("online", net);
    window.addEventListener("offline", net);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("beforeinstallprompt", beforeInstall);
    window.addEventListener("appinstalled", installed);
    window.addEventListener("message", message);
    return () => {
      clearInterval(interval);
      window.removeEventListener("hashchange", hash);
      window.removeEventListener("online", net);
      window.removeEventListener("offline", net);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("beforeinstallprompt", beforeInstall);
      window.removeEventListener("appinstalled", installed);
      window.removeEventListener("message", message);
    };
  }, []);
  useEffect(() => {
    setLimit(30);
  }, [search, filter]);
  useEffect(() => {
    const expired = () => {
      requestVersion.current++;
      setSnapshot(null);
      setAuthRequired(true);
    };
    window.addEventListener("cyara:session-expired", expired);
    return () => window.removeEventListener("cyara:session-expired", expired);
  }, []);
  const rows = useMemo(
    () => (snapshot ? materialRows(snapshot.state) : []),
    [snapshot],
  );
  const activities = useMemo(
    () => (snapshot ? activityRows(snapshot.state) : []),
    [snapshot],
  );
  const receipts = useMemo(
    () =>
      snapshot
        ? currentReceipts(snapshot.state).sort((a, b) =>
            b.day.localeCompare(a.day),
          )
        : [],
    [snapshot],
  );
  const selected = route.startsWith("item/")
    ? rows.find((x) => x.id === route.split("/")[1])
    : null;
  const active = selected ? "materials" : route;
  const matches = useMemo(() => {
    const q = normalize(search.trim());
    const found = rows.filter((row) => {
      const match = q.startsWith("cod:")
        ? row.id === q.slice(4).trim()
        : q.startsWith("p12:")
          ? row.p12 === q.slice(4).trim()
          : !q ||
            normalize(row.name + " " + row.id + " " + row.p12).includes(q);
      return (
        match &&
        (filter === "Todos" ||
          (filter === "Crítico" && row.critical) ||
          (filter === "A conferir" && (row.validation || row.status === "A conferir")) ||
          (filter === "Divergência" &&
            !row.physicalUncounted &&
            Number.isFinite(row.system) &&
            Number.isFinite(row.physical) &&
            row.system !== row.physical))
      );
    });
    if (!q || q.includes(":")) return found;
    const rank = (row) => normalize(row.id) === q ? 0 : normalize(row.p12) === q ? 1 : 2;
    return found.sort((left, right) => rank(left) - rank(right));
  }, [rows, search, filter]);
  function navigate(next) {
    setMenu(false);
    location.hash = next;
  }
  function select(row) {
    setPick(null);
    setCamera(false);
    navigate("item/" + row.id);
  }
  function openMovement(row, mode = "entry") {
    if (!can("inventory.write")) return;
    setEditor({ code: row.id, mode });
    setAmount(
      mode === "physical-count" && Number.isFinite(row.physical)
        ? String(row.physical)
        : "",
    );
    setDay(today());
    setError("");
  }
  function startPick(mode) {
    if (!can("inventory.write")) return;
    setSearch("");
    setFilter("Todos");
    setPick(mode);
  }
  function clearPending(key = pendingKey()) {
    setPending(null);
    try {
      sessionStorage.removeItem(key);
    } catch {}
  }
  async function persist(operation) {
    if (savingRef.current) return;
    const storageKey = pendingKey();
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      setPending(operation);
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(operation));
      } catch {}
      const response = await api("/api/movements", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-HSB-Request": "1" },
        body: JSON.stringify(operation),
      });
      const result = await response.json();
      clearPending(storageKey);
      setEditor(null);
      await refresh();
      setNotice("Lançamento confirmado · " + displayTime(result.updatedAt));
    } catch (e) {
      if (e.status && e.status < 500) {
        clearPending(storageKey);
        if (e.status === 409) await refresh().catch(() => {});
      }
      setError(e.message);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }
  function submit(e) {
    e.preventDefault();
    const operation = {
      id: crypto.randomUUID(),
      revision: snapshot.revision,
      code: editor.code,
      mode: editor.mode,
      amount: Number(amount),
      day,
    };
    if (!amount.trim() || !Number.isFinite(operation.amount)) return;
    persist(operation);
  }
  async function readPhoto(e) {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const request = ++photoRequest.current;
    setCameraCandidates([]);
    if (file.size > 20 * 1024 * 1024) {
      setCameraStatus("Escolha uma foto de até 20 MB ou digite o código.");
      return;
    }
    setCameraStatus("Lendo a etiqueta…");
    const url = URL.createObjectURL(file);
    try {
      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      const reader = new BrowserMultiFormatReader();
      const code = (await reader.decodeFromImageUrl(url)).getText().trim();
      if (request !== photoRequest.current) return;
      const candidates = rows.filter(
        (row) => row.id === code || row.p12 === code,
      );
      if (candidates.length === 1) {
        setCameraStatus("");
        select(candidates[0]);
      } else if (candidates.length) {
        setCameraCandidates(candidates);
        setCameraStatus("Escolha o material correspondente.");
      } else
        setCameraStatus(
          "Código " + code + " lido. Ele não consta no cadastro oficial.",
        );
    } catch {
      if (request !== photoRequest.current) return;
      setCameraStatus(
        "Código não identificado. Enquadre o código inteiro com boa luz ou use Digitar código.",
      );
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const editing = editor ? rows.find((row) => row.id === editor.code) : null;
  const moduleName = route.startsWith("module/") ? route.split("/")[1] : null;
  const moduleGroup = moduleGroups.find(([, names]) => names.includes(moduleName));
  const restrictedModule = moduleName && Object.hasOwn(modules, moduleName) &&
    !can(modulePermission(moduleName));
  if (authRequired) return <Login onLogin={() => refresh()} />;
  if (snapshot?.account?.user?.mustChangePassword)
    return (
      <div className="workspace-root miniapp-root required-password">
        <Logo />
        <MyAccount account={snapshot.account} onUpdated={refresh} forced />
        <button
          className="subtle-button"
          onClick={async () => {
            await api("/logout", {
              method: "POST",
              headers: { "X-HSB-Request": "1" },
            });
            setSnapshot(null);
            setAuthRequired(true);
          }}
        >
          Sair da conta
        </button>
      </div>
    );
  if (!snapshot)
    return (
      <div className="workspace-root startup">
        <Logo />
        {loading ? (
          <>
            <span className="loading-orbit" />
            <h1>Carregando seu estoque</h1>
          </>
        ) : (
          <>
            <WifiOff size={32} />
            <h1>Não foi possível conectar</h1>
            <p>{error}</p>
            <button
              className="primary"
              onClick={() => {
                setLoading(true);
                refresh().catch(() => {});
              }}
            >
              Tentar novamente
            </button>
          </>
        )}
      </div>
    );
  return (
    <MotionConfig reducedMotion="user">
      <div className="workspace-root miniapp-root">
        <header className="global-header">
          <Logo />
          <button
            className="mini-unit account-shortcut"
            onClick={() => navigate("account")}
          >
            {snapshot.account.user
              ? snapshot.account.user.nome +
                " · " +
                snapshot.account.user.cargoNome
              : "Concluir cadastro individual"}
          </button>
          <button
            className="command-trigger"
            onClick={() => {
              setSearch("");
              setFilter("Todos");
              setPick("lookup");
            }}
          >
            <Search size={16} />
            <span>Buscar material ou código</span>
          </button>
          <span className={"mini-sync " + (!online || error ? "unsynced" : "")}>
            <i />
            {online
              ? error
                ? "Verificar conexão"
                : "Sincronizado"
              : "Sem conexão"}
          </span>
          <button
            className="icon-button"
            aria-label="Abrir menu"
            onClick={() => setMenu(true)}
          >
            <MoreHorizontal size={23} />
          </button>
        </header>
        <div className="workspace-layout">
          <nav
            className="navigation-rail mini-nav"
            aria-label="Navegação principal"
          >
            {[
              ["home", "Início", LayoutGrid],
              ["materials", "Materiais", Package],
              ["scan", "Ler etiqueta", ScanLine],
              can("receipts.import") ? ["module/conference", "Conferência", ClipboardCheck] : ["receive", "Receber", ArrowDownToLine],
              ["more", "Mais", MoreHorizontal],
            ].map(([name, label, Icon]) => (
              <button
                key={name}
                aria-label={label}
                disabled={
                  (name === "receive" && !can("inventory.write")) ||
                  (["materials", "scan"].includes(name) &&
                    !can("inventory.read"))
                }
                aria-current={active === name ? "page" : undefined}
                className={name === "scan" ? "scanner-nav" : ""}
                onClick={() =>
                  name === "scan"
                    ? (setCameraStatus(""), setCamera(true))
                    : name === "receive"
                      ? startPick("entry")
                      : name === "more"
                        ? setMenu(true)
                        : navigate(name)
                }
              >
                <Icon size={21} />
                <span>{label === "Ler etiqueta" ? "Ler" : label}</span>
              </button>
            ))}
          </nav>
          <main className="main-workspace mini-main">
            <InstallUpdate
              busy={
                saving ||
                Boolean(editor) ||
                Boolean(pending) ||
                Boolean(moduleName)
              }
            />
            {!online && (
              <div className="feedback" role="status">
                <WifiOff size={17} />
                Sem conexão. Os dados exibidos são da última leitura.
              </div>
            )}
            {pending && (
              <div className="feedback pending-warning" role="alert">
                <span>Há um lançamento aguardando confirmação.</span>
                <button
                  disabled={saving || !online}
                  onClick={() => persist(pending)}
                >
                  {saving ? "Verificando…" : "Verificar lançamento"}
                </button>
              </div>
            )}
            {notice && (
              <div className="feedback" role="status">
                <Check size={17} />
                {notice}
                <button
                  className="icon-button"
                  aria-label="Fechar confirmação"
                  onClick={() => setNotice("")}
                >
                  <X size={16} />
                </button>
              </div>
            )}
            {error && !editor && (
              <div className="feedback" role="alert">
                <span>{error}</span>
                <button
                  className="icon-button"
                  aria-label="Atualizar estoque"
                  onClick={() => refresh().catch(() => {})}
                >
                  <RefreshCw size={17} />
                </button>
              </div>
            )}
            {active === "account" ? (
              <>
                <div className="workspace-heading">
                  <div className="page-title">
                    <h1>Minha conta</h1>
                  </div>
                </div>
                <MyAccount account={snapshot.account} onUpdated={refresh} />
              </>
            ) : !can("inventory.read") ? (
              <div className="access-empty">
                <ShieldCheck size={40} />
                <h1>Seu acesso está ativo</h1>
                <p>
                  A consulta de estoque ainda não foi liberada para sua conta.
                  Procure a administração para revisar suas permissões.
                </p>
                <button
                  className="subtle-button"
                  onClick={() => navigate("account")}
                >
                  Minha conta
                </button>
              </div>
            ) : active === "home" ? (
              <>
                <div className="workspace-heading">
                  <div className="page-title">
                    <h1>Seu almoxarifado</h1>
                    <p className="mini-last-change">
                      Última alteração · {displayTime(snapshot.updatedAt)}
                    </p>
                  </div>
                  <button
                    className="primary small"
                    disabled={!can("receipts.import") && !can("inventory.write")}
                    onClick={() => can("receipts.import") ? navigate("module/conference") : startPick("entry")}
                  >
                    {can("receipts.import") ? <ClipboardCheck size={16} /> : <Plus size={16} />}
                    <span>{can("receipts.import") ? "Importar espelho do dia" : "Registrar entrada física"}</span>
                  </button>
                </div>
                <Workday snapshot={snapshot} can={can} navigate={navigate} />
                {!snapshot.state.settings.confirmed && (
                  <button
                    className="assumption-note"
                    onClick={() => navigate("module/settings")}
                  >
                    Consumo CD30 × 7 estimado. Confirmar parâmetros
                    <ChevronRight size={13} />
                  </button>
                )}
                <VisualDashboard
                  canWrite={can("inventory.write")}
                  items={rows}
                  activity={activities}
                  liveState={snapshot.state}
                  onNavigate={(name, status = "Todos", id) => {
                    setFilter(status);
                    if (id) navigate("item/" + id);
                    else
                      navigate(
                        name === "Histórico"
                          ? "history"
                          : name === "Recebimentos"
                            ? "receipts"
                            : "materials",
                      );
                  }}
                  onEntry={() => startPick("entry")}
                  onCount={() => navigate("module/stocktake")}
                  onSearch={() => { setFilter("Todos"); setSearch(""); navigate("materials"); }}
                />
              </>
            ) : active === "materials" ? (
              <>
                <div className="workspace-heading">
                  <div className="page-title">
                    <h1>Materiais</h1>
                    <p className="mini-last-change">
                      {fmt(rows.length)} códigos oficiais
                    </p>
                  </div>
                  <button
                    className="icon-button"
                    aria-label="Ler etiqueta"
                    onClick={() => {
                      setCameraStatus("");
                      setCamera(true);
                    }}
                  >
                    <ScanLine size={24} />
                  </button>
                </div>
                <label className="mini-search">
                  <Search size={18} />
                  <input
                    type="search"
                    placeholder="Código, P12 ou descrição"
                    aria-label="Buscar no cadastro"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
                <div className="mini-filters">
                  {["Todos", "Crítico", "A conferir", "Divergência"].map(
                    (name) => (
                      <button
                        key={name}
                        aria-pressed={filter === name}
                        onClick={() => setFilter(name)}
                      >
                        {name}
                      </button>
                    ),
                  )}
                </div>
                <p role="status" className="mini-subcopy">{fmt(matches.length)} {matches.length === 1 ? "material encontrado" : "materiais encontrados"}</p>
                <div className="mini-material-list">
                  {matches.slice(0, limit).map((row) => (
                    <MaterialCard
                      key={row.id}
                      row={row}
                      onClick={() => select(row)}
                    />
                  ))}
                </div>
                {!matches.length && (
                  <div className="empty">
                    <p>Tente outro código ou nome, ou volte à lista completa.</p>
                    <button type="button" className="subtle-button" onClick={() => {
                      setSearch("");
                      setFilter("Todos");
                    }}>Limpar busca e filtros</button>
                  </div>
                )}
                {limit < matches.length && (
                  <button
                    className="subtle-button full load-more"
                    onClick={() => setLimit((n) => n + 30)}
                  >
                    Mostrar mais · {fmt(matches.length - limit)} restantes
                  </button>
                )}
              </>
            ) : active === "history" || active === "receipts" ? (
              <>
                <div className="workspace-heading">
                  <div className="page-title">
                    <h1>
                      {active === "history" ? "Movimentações" : "Recebimentos"}
                    </h1>
                    <p className="mini-last-change">
                      {active === "history"
                        ? activities.length + " registros de auditoria"
                        : receipts.length + " registros consolidados"}
                    </p>
                  </div>
                  {active === "receipts" && can("receipts.import") && (
                    <button type="button" className="primary small" onClick={() => navigate("module/conference")}>
                      <ClipboardCheck size={16} /> <span>Importar espelho do dia</span>
                    </button>
                  )}
                </div>
                <label className="search-field module-search">
                  Buscar no histórico
                  <input type="search" value={historySearch} placeholder="Código, nome ou operação"
                    onChange={(e) => { setHistorySearch(e.target.value); setLimit(30); }} />
                </label>
                {(() => {
                  const rows = active === "history"
                  ? activities
                  : receipts.map((row) => ({
                      title: row.name,
                      name:
                        row.code +
                        " · " +
                        row.day.split("-").reverse().join("/") +
                        " · " +
                        (row.event || "principal"),
                      value: fmt(row.confirmed),
                      time: row.loaded
                        ? displayTime(row.loaded)
                        : "Horário desconhecido",
                      detail:
                        "Solicitado " +
                        fmt(row.requested) +
                        " · Confirmado " +
                        fmt(row.confirmed),
                      type: "entry",
                    }))
                ;
                  const term = normalize(historySearch).trim();
                  const found = rows.filter((row) =>
                    normalize([row.code, row.title, row.name, row.time, row.by].join(" ")).includes(term));
                  return <>
                    <p className="mini-subcopy" role="status">{fmt(found.length)} registros encontrados</p>
                    {found.length === 0 && (
                      <section className="empty history-empty">
                        <h2>{term ? "Nenhum resultado para esta busca" :
                          active === "receipts" ? "Nenhum recebimento registrado" : "Nenhuma movimentação registrada"}</h2>
                        <p>{term ? "Você pode limpar a busca para voltar à lista completa." :
                          active === "receipts" ? "Importe o espelho e finalize a conferência para registrar o que chegou." :
                          "Os lançamentos confirmados aparecem aqui."}</p>
                        {term ? (
                          <button type="button" className="subtle-button" onClick={() => setHistorySearch("")}>Limpar busca</button>
                        ) : null}
                      </section>
                    )}
                    {found.slice(0, limit)
                  .map((row, i) => (
                    <details className="mini-history-row" key={i}>
                      <summary>
                        <span className="event-icon">
                          {row.type === "entry" ? (
                            <ArrowDownToLine size={17} />
                          ) : (
                            <ClipboardCheck size={17} />
                          )}
                        </span>
                        <span>
                          <b>{row.title}</b>
                          <small>{row.name}</small>
                          <small>{row.time}</small>
                          {row.by && <small>Por {row.by}</small>}
                        </span>
                        <strong>{row.value}</strong>
                        <ChevronRight size={14} />
                      </summary>
                      <p>{row.code && <>Código {row.code}<br /></>}{row.detail || row.source}</p>
                    </details>
                  ))}
                    {limit < found.length && <button className="subtle-button full"
                      onClick={() => setLimit((n) => n + 30)}>Mostrar mais</button>}
                  </>;
                })()}
              </>
            ) : moduleName &&
              modules[moduleName] &&
              can(modulePermission(moduleName)) ? (
              <>
                <div className="workspace-heading">
                  <div className="page-title">
                    <div><h1>{modules[moduleName][0]}</h1><p className="module-purpose">{modules[moduleName][2]}</p></div>
                  </div>
                  <button
                    className="icon-button"
                    aria-label="Voltar ao início"
                    onClick={() => navigate("home")}
                  >
                    <ArrowLeft size={20} />
                  </button>
                </div>
                <RelatedModules group={moduleGroup} current={moduleName}
                  canOpen={(name) => can(modulePermission(name))} navigate={navigate}
                  showMenu={() => setMenu(true)} />
                <LegacyModule key={route} name={moduleName} latest={route === "module/email/latest"} />
              </>
            ) : (
              <div className="empty">
                <h1>{restrictedModule ? "Acesso restrito" : "Página não encontrada"}</h1>
                <p>{restrictedModule ? "Sua conta não tem acesso a esta função. Veja o que está disponível no menu." :
                  "O endereço pode ter mudado. Encontre a função pelo menu do Cyara."}</p>
                <button className="subtle-button" onClick={() => setMenu(true)}>Ver funções</button>
                <button className="primary" onClick={() => navigate("home")}>
                  Ir para o início
                </button>
              </div>
            )}
          </main>
        </div>
        <Sheet
          open={Boolean(selected)}
          onOpenChange={(open) => {
            if (!open) navigate("materials");
          }}
          title="Material"
        >
          <>
            {selected && (
              <>
                <div className="live-detail-head">
                  <span className="item-box">
                    <Package size={29} />
                  </span>
                  <span className="material-id">
                    {selected.id} · P12 {selected.p12 || "—"}
                  </span>
                </div>
                <h2 className="live-item-title">{selected.name}</h2>
                <p className="live-item-category">{selected.presentation}</p>
                <div className="balances">
                  <div>
                    <label>Sistêmico</label>
                    <strong>{fmt(selected.system)}</strong>
                    <span>
                      {selected.system === null
                        ? "Sem saldo informado"
                        : "unidades"}
                    </span>
                  </div>
                  <div>
                    <label>Físico</label>
                    <strong>{fmt(selected.physical)}</strong>
                    <span>
                      {selected.physical === null
                        ? "Sem saldo informado"
                        : selected.physicalUncounted ? "Não conferido" : "unidades"}
                    </span>
                  </div>
                </div>
                <div className="discrepancy">
                  <ClipboardCheck size={16} />
                  <span>{selected.physicalUncounted ? "Físico não conferido" : "Divergência"}</span>
                  <b>
                    {!selected.physicalUncounted && Number.isFinite(selected.system) &&
                    Number.isFinite(selected.physical)
                      ? fmt(selected.physical - selected.system)
                      : "Sem comparação"}
                  </b>
                </div>
                <p className="mini-last-change">
                  Última alteração do material ·{" "}
                  {displayTime(selected.updatedAt)}
                </p>
                <div className="live-detail-actions">
                  <button
                    className="primary"
                    disabled={
                      !online ||
                      saving ||
                      Boolean(pending) ||
                      !can("inventory.write")
                    }
                    onClick={() => openMovement(selected, "entry")}
                  >
                    <Plus size={17} />
                    Registrar entrada (+)
                  </button>
                  <button
                    className="subtle-button"
                    disabled={
                      !online ||
                      saving ||
                      Boolean(pending) ||
                      !can("inventory.write")
                    }
                    onClick={() => openMovement(selected, "physical-count")}
                  >
                    <NotebookPen size={17} />
                    Contagem física
                  </button>
                  <button
                    className="subtle-button"
                    disabled={
                      !online ||
                      saving ||
                      Boolean(pending) ||
                      !can("inventory.write")
                    }
                    onClick={() => openMovement(selected, "withdrawal")}
                  >
                    <ArrowUpRight size={17} />
                    Registrar saída (−)
                  </button>
                </div>
                <dl className="properties">
                  <div>
                    <dt>Referência sistêmica</dt>
                    <dd>{selected.raw.sd || "Sem data"}</dd>
                  </div>
                  <div>
                    <dt>Referência física</dt>
                    <dd>{selected.raw.fd || "Sem data"}</dd>
                  </div>
                  <div>
                    <dt>Registro sistêmico</dt>
                    <dd>{displayTime(selected.raw.st)}</dd>
                  </div>
                  <div>
                    <dt>Registro físico</dt>
                    <dd>{displayTime(selected.raw.ft)}</dd>
                  </div>
                  <div>
                    <dt>Origem física</dt>
                    <dd>{selected.source}</dd>
                  </div>
                  <div>
                    <dt>Consumo semanal</dt>
                    <dd>
                      {fmt(selected.weekly)}{" "}
                      {selected.raw.manual === null ? "(estimado)" : ""}
                    </dd>
                  </div>
                  <div>
                    <dt>Meta</dt>
                    <dd>{fmt(selected.target)}</dd>
                  </div>
                </dl>
                <h3 className="mini-subheading">Substitutos oficiais</h3>
                <p className="mini-subcopy">
                  Confira apresentação e unidade antes de substituir.
                </p>
                {selected.subs.map((code) => {
                  const row = rows.find((item) => item.id === code);
                  return row ? (
                    <MaterialCard
                      key={code}
                      row={row}
                      onClick={() => select(row)}
                    />
                  ) : (
                    <p key={code}>{code} · código sem cadastro</p>
                  );
                })}
                {!selected.subs.length && (
                  <p className="mini-subcopy">
                    Nenhum substituto oficial informado.
                  </p>
                )}
              </>
            )}
          </>
        </Sheet>
        <Sheet
          open={Boolean(pick)}
          onOpenChange={(open) => {
            if (!open) setPick(null);
          }}
          title={pick === "lookup" ? "Buscar material" : "Escolha o material"}
        >
          <label className="mini-search">
            <Search size={18} />
            <input
              autoFocus
              type="search"
              aria-label={pick === "lookup" ? "Buscar material" : "Buscar para lançamento"}
              placeholder="Código, P12 ou descrição"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <p className="mini-subcopy" role="status">
            {search.trim() ? `${fmt(matches.length)} materiais encontrados` : "Digite um código, P12 ou nome para localizar um material."}
          </p>
          {search.trim() && matches.length === 0 &&
            <p className="empty">Confira o código da etiqueta ou busque pelo nome do material.</p>}
          <div className="picker-results">
            {matches.slice(0, 30).map((row) => (
              <MaterialCard
                row={row}
                key={row.id}
                onClick={() => {
                  const mode = pick;
                  setPick(null);
                  if (mode === "lookup") select(row);
                  else openMovement(row, mode);
                }}
              />
            ))}
          </div>
          <p className="mini-subcopy">
            Para buscar só pelo código, digite cod: antes do número. Para buscar só pelo P12, use p12:.
          </p>
        </Sheet>
        <Sheet
          open={camera}
          onOpenChange={setCamera}
          title="Consultar etiqueta"
        >
          <div className="camera-target">
            <SupplyGlyph kind="scan" />
          </div>
          <p className="mini-subcopy">
            Fotografe apenas a etiqueta, com o código de barras ou QR inteiro no enquadramento.
          </p>
          <label className="primary full camera-file">
            <ScanLine size={20} />
            Fotografar etiqueta
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={readPhoto}
            />
          </label>
          <label className="subtle-button full camera-file">
            Escolher foto da galeria
            <input type="file" accept="image/*" onChange={readPhoto} />
          </label>
          <button
            className="subtle-button full"
            onClick={() => {
              setCamera(false);
              setSearch("");
              setFilter("Todos");
              setPick("lookup");
            }}
          >
            Digitar código
          </button>
          <p role="status" className="mini-subcopy">
            {cameraStatus}
          </p>
          {cameraCandidates.length > 1 && <h3>Códigos encontrados</h3>}
          {cameraCandidates.map((row) => (
            <MaterialCard key={row.id} row={row} onClick={() => select(row)} />
          ))}
        </Sheet>
        <Sheet
          open={Boolean(editor)}
          onOpenChange={(open) => {
            if (!open && !saving) setEditor(null);
          }}
          title={editor ? modes[editor.mode] : "Lançamento"}
        >
          <>
            {editing && (
              <form className="live-form" onSubmit={submit}>
                <h3>{editing.name}</h3>
                <p className="mini-subcopy">
                  {editing.id} · Confira unidade e data do lançamento.
                </p>
                {!editor.mode.endsWith("count") && <label>
                  Tipo de lançamento
                  <select
                    disabled={saving || Boolean(pending)}
                    value={editor.mode}
                    onChange={(e) => {
                      setEditor({ ...editor, mode: e.target.value });
                      setAmount("");
                    }}
                  >
                    {Object.entries(modes).filter(([mode]) => !mode.endsWith("count")).map(([mode, label]) => (
                      <option key={mode} value={mode}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>}
                <label>
                  {editor.mode.endsWith("count") ? "Total contado" : "Quantidade movimentada"}
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="any"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    disabled={saving || Boolean(pending)}
                  />
                </label>
                <label>
                  Data de referência
                  <input
                    type="date"
                    max={today()}
                    required
                    value={day}
                    onChange={(e) => setDay(e.target.value)}
                    disabled={saving || Boolean(pending)}
                  />
                </label>
                <div className="live-calculation">
                  <span>
                    Sistêmico atual <b>{fmt(editing.system)}</b>
                  </span>
                  <span>
                    Físico atual <b>{fmt(editing.physical)}</b>
                  </span>
                </div>
                <MovementPreview mode={editor.mode} item={editing} amount={amount} />
                {error && (
                  <p role="alert" className="form-error">
                    {error}
                  </p>
                )}
                <button
                  className="primary full"
                  type="submit"
                  disabled={saving || !online || Boolean(pending)}
                >
                  {saving ? (
                    <RefreshCw size={18} className="spinning" />
                  ) : (
                    <Check size={18} />
                  )}
                  Confirmar lançamento
                </button>
                {pending && (
                  <button
                    className="subtle-button full"
                    type="button"
                    disabled={saving || !online}
                    onClick={() => persist(pending)}
                  >
                    Verificar lançamento pendente
                  </button>
                )}
              </form>
            )}
          </>
        </Sheet>
        <Sheet open={menu} onOpenChange={setMenu} title="Seu Cyara">
          <div className="mini-menu">
            <button onClick={() => navigate("account")}>
              <span>
                <ShieldCheck size={21} />
              </span>
              <b>Minha conta e senha</b>
              <ChevronRight size={16} />
            </button>
            <ModuleMenu canOpen={(name) => can(modulePermission(name))} navigate={navigate} />
            <button type="button" onClick={() => {
              location.assign("/atualizar.html?voltar=" + encodeURIComponent(location.hash || "#home"));
            }}>
              <span><RefreshCw size={21} /></span>
              <b>Atualizar aplicativo</b>
              <ChevronRight size={16} />
            </button>
            <button
              onClick={async () => {
                if (install) {
                  await install.prompt();
                  setInstall(null);
                } else setInstallHelp(true);
              }}
            >
              <span>
                <Download size={21} />
              </span>
              <b>Instalar no celular</b>
              <ChevronRight size={16} />
            </button>
            <button
              onClick={async () => {
                await api("/logout", {
                  method: "POST",
                  headers: { "X-HSB-Request": "1" },
                });
                setSnapshot(null);
                setAuthRequired(true);
              }}
            >
              <span>
                <LogOut size={21} />
              </span>
              <b>Sair da conta</b>
            </button>
          </div>
        </Sheet>
        <Sheet
          open={installHelp}
          onOpenChange={setInstallHelp}
          title="Adicionar à tela inicial"
        >
          <p className="mini-subcopy">
            No iPhone, abra o Cyara no Safari, toque em Compartilhar e escolha
            Adicionar à Tela de Início.
          </p>
          <p className="mini-subcopy">
            No Android, abra o menu do Chrome e escolha Instalar aplicativo ou
            Adicionar à tela inicial.
          </p>
        </Sheet>
      </div>
    </MotionConfig>
  );
}
const movementHelp = {
  entry: "Soma a quantidade somente ao saldo físico. Se você já lançou pelo espelho, use o histórico para conferir.",
  "physical-count": "Define o saldo físico final para a data informada. Zero confirma que o físico está vazio.",
  withdrawal: "Subtrai a quantidade do saldo físico.",
};
function MovementPreview({ mode, item, amount }) {
  const quantity = Number(amount);
  const isCount = mode.endsWith("count");
  const add = mode === "entry";
  const current = item.physical ?? (add ? 0 : null);
  const result = isCount ? quantity : current === null ? null : current + (add ? quantity : -quantity);
  const entered = String(amount).trim() !== "" && Number.isFinite(quantity) &&
    (isCount ? quantity >= 0 : quantity > 0);
  return (
    <>
      <p className="mini-subcopy">{movementHelp[mode]}</p>
      {entered && <div className="calculation-result" aria-live="polite">
        <strong>Saldo após salvar</strong>
        <div>{result === null ? "Saldo físico atual desconhecido" :
          result < 0 ? "Quantidade maior que o saldo disponível" :
          isCount ? "Físico · " + fmt(result) :
            `Físico · ${fmt(current)} ${add ? "+" : "−"} ${fmt(quantity)} = ${fmt(result)}`}</div>
      </div>}
    </>
  );
}
function MaterialCard({ row, onClick }) {
  return (
    <button className="live-material" onClick={onClick}>
      <span className="live-material-icon">
        <Package size={22} />
      </span>
      <span>
        <b>{row.name}</b>
        <small>
          {row.id} · P12 {row.p12 || "—"}
        </small>
        <span className="live-material-values">
          <span>
            S <strong>{fmt(row.system)}</strong>
          </span>
          <span>
            F <strong>{fmt(row.physical)}</strong>
          </span>
          <em
            className={
              row.critical ? "critical" : row.validation ? "review" : ""
            }
          >
            {row.status}
          </em>
        </span>
      </span>
      <ChevronRight size={17} />
    </button>
  );
}
function Login({ onLogin }) {
  return (
    <div className="workspace-root miniapp-root startup mini-login account-login">
      <Logo />
      <AccountAccess onLogin={onLogin} />
      <InstallUpdate busy={false} />
    </div>
  );
}
function Sheet({ open, onOpenChange, title, children }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal container={document.querySelector(".miniapp-root")}>
        <Dialog.Overlay className="mini-sheet-overlay" />
        <Dialog.Content
          className="mini-sheet"
          onOpenAutoFocus={(e) => {
            if (window.innerWidth < 641) e.preventDefault();
          }}
        >
          <div className="sheet-handle" />
          <header>
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close className="icon-button" aria-label="Fechar painel">
              <X size={21} />
            </Dialog.Close>
          </header>
          <Dialog.Description className="sr-only">
            {title} no Cyara
          </Dialog.Description>
          <div className="sheet-body">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function RelatedModules({ group, current, canOpen, navigate, showMenu }) {
  const links = (
    <nav className="module-context" aria-label={group?.[0] || "Funções relacionadas"}>
      <button type="button" className="subtle-button" onClick={showMenu}>Todas as funções</button>
      {group?.[1].filter((name) => name !== current && canOpen(name)).map((name) =>
        <button type="button" className="subtle-button" key={name}
          onClick={() => navigate(moduleRoute(name))}>{modules[name][0]}</button>)}
    </nav>
  );
  return (
    <details className="conference-related">
      <summary>{current === "conference" ? "Outras funções de recebimento" : "Funções relacionadas"}</summary>
      {links}
    </details>
  );
}
function LegacyModule({ name, latest }) {
  const frame = useRef(null);
  const [height, setHeight] = useState(900),
    [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(false);
    const listener = (e) => {
      if (
        e.origin === location.origin &&
        e.source === frame.current?.contentWindow &&
        e.data?.type === "cyara:module-height" && Number.isFinite(e.data.height)
      )
        setHeight(Math.max(500, Math.min(e.data.height, 20000)));
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, [name]);
  return (
    <div className="legacy-module">
      {!ready && (
        <div className="module-loading">
          <span className="loading-orbit" />
          Carregando módulo…
        </div>
      )}
      <iframe
        ref={frame}
        key={name}
        title={modules[name][0]}
        src={
          "/operacao/?embed=1&view=" + name + (latest ? "&latest=1" : "")
        }
        style={{ height }}
        onLoad={() => setReady(true)}
      />
      <a className="module-external" href={"/operacao/?view=" + name + (latest ? "&latest=1" : "")}>
        Abrir módulo em tela inteira
        <ArrowUpRight size={14} />
      </a>
    </div>
  );
}
