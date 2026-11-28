import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Command,
  Search,
  Package,
  ScanLine,
  Plus,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ArrowRight,
  ArrowLeft,
  SlidersHorizontal,
  PanelRightClose,
  PanelRightOpen,
  Clock3,
  Boxes,
  ClipboardCheck,
  History,
  LayoutGrid,
  Building2,
  X,
  LifeBuoy,
  MoreHorizontal,
  ArrowDownToLine,
  NotebookPen,
} from "lucide-react";
import "./workspace.css";
import VisualDashboard, { SupplyGlyph } from "./VisualDashboard.jsx";
import { MotionConfig } from "motion/react";

const initial = [
  {
    id: "428303",
    name: "Curativo de espuma Proximel",
    presentation: "10 × 10 cm",
    category: "Curativos",
    system: 150,
    physical: 130,
    status: "A conferir",
    location: "MC · 07.04.01",
  },
  {
    id: "137758",
    name: "Agulha de aspiração",
    presentation: "18G · 1,2 × 25 mm",
    category: "Correlatos",
    system: 4400,
    physical: 4400,
    status: "Conferido",
    location: "1.01.07.048.01",
  },
  {
    id: "413313",
    name: "Aciclovir",
    presentation: "Material de demonstração",
    category: "Medicamentos",
    system: 0,
    physical: 0,
    status: "Crítico",
    location: "MD · 10.03.02",
  },
  {
    id: "276978",
    name: "Curativo Allevyn Life",
    presentation: "10,3 × 10,3 cm",
    category: "Curativos",
    system: 85,
    physical: 85,
    status: "Conferido",
    location: "MC · 07.04.02",
  },
  {
    id: "336807",
    name: "Curativo Allevyn Life",
    presentation: "12,9 × 12,9 cm",
    category: "Curativos",
    system: 36,
    physical: 30,
    status: "A conferir",
    location: "MC · 07.04.03",
  },
];
const seeds = [
  {
    title: "Entrada recebida",
    name: "Curativo de espuma Proximel",
    value: "+50",
    time: "09h42",
    source: "Espelho de recebimento",
    type: "entry",
  },
  {
    title: "Contagem física",
    name: "Curativo Allevyn Life",
    value: "30",
    time: "09h18",
    source: "Conferência manual",
    type: "count",
  },
  {
    title: "Recebimento conferido",
    name: "Agulha de aspiração",
    value: "+4.400",
    time: "08h56",
    source: "Espelho de recebimento",
    type: "entry",
  },
];
const fmt = (n) => n.toLocaleString("pt-BR");
const tones = { mineral: "Azul mineral", safira: "Safira", grafite: "Grafite" };
function Logo() {
  return (
    <span className="logo">
      <span aria-hidden="true" className="logo-symbol">
        <i />
        <i />
      </span>
      cyara<span className="logo-period">.</span>
    </span>
  );
}
function State({ value }) {
  return (
    <span
      className={
        "state " +
        (value === "Conferido"
          ? "ok"
          : value === "Crítico"
            ? "critical"
            : "review")
      }
    >
      <i />
      {value}
    </span>
  );
}
function App() {
  const [narrow, setNarrow] = useState(window.innerWidth < 1024);
  const [items, setItems] = useState(initial),
    [selected, setSelected] = useState(initial[0].id),
    [mobileDetail, setMobileDetail] = useState(false),
    [inspector, setInspector] = useState(false),
    [view, setView] = useState("Operação"),
    [filter, setFilter] = useState("Todos"),
    [search, setSearch] = useState(""),
    [command, setCommand] = useState(false),
    [tone, setTone] = useState("mineral"),
    [activity, setActivity] = useState(seeds),
    [editor, setEditor] = useState(false),
    [entryMode, setEntryMode] = useState("Entrada"),
    [amount, setAmount] = useState("50"),
    [notice, setNotice] = useState("");
  const item = items.find((row) => row.id === selected);
  const pending = items.filter((row) => row.status !== "Conferido").length;
  const rows = items.filter(
    (row) =>
      (filter === "Todos" || row.status === filter) &&
      (row.name + " " + row.id).toLowerCase().includes(search.toLowerCase()),
  );
  useEffect(() => {
    const media = matchMedia("(max-width:1023px)");
    const change = () => setNarrow(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    const handle = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setCommand((open) => !open);
      }
    };
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, []);
  function select(row) {
    setSelected(row.id);
    setMobileDetail(true);
    setInspector(true);
    setCommand(false);
  }
  function commit(e) {
    e.preventDefault();
    const qty = Number(amount);
    const physical = entryMode === "Entrada" ? item.physical + qty : qty;
    const system = entryMode === "Entrada" ? item.system + qty : item.system;
    setItems((old) =>
      old.map((row) =>
        row.id === item.id
          ? {
              ...row,
              system,
              physical,
              status: system === physical ? "Conferido" : "A conferir",
            }
          : row,
      ),
    );
    const time = new Date().toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    });
    setActivity((old) => [
      {
        title: entryMode === "Entrada" ? "Entrada recebida" : "Contagem física",
        name: item.name,
        value: entryMode === "Entrada" ? "+" + fmt(qty) : fmt(qty),
        time,
        source: "Simulação de design",
        type: entryMode === "Entrada" ? "entry" : "count",
      },
      ...old,
    ]);
    setEditor(false);
    setNotice(
      entryMode === "Entrada"
        ? "Entrada registrada na prévia."
        : "Contagem registrada na prévia.",
    );
  }
  function openEditor(mode) {
    setEntryMode(mode);
    setAmount(mode === "Entrada" ? "50" : String(item.physical));
    setEditor(true);
  }
  const inspect = (
    <>
      <div className="inspector-top">
        <span>Material selecionado</span>
        <button
          aria-label="Fechar detalhes"
          className="icon-button"
          onClick={() => {
            setInspector(false);
            setMobileDetail(false);
          }}
        >
          <PanelRightClose size={17} />
        </button>
      </div>
      <div className="inspector-content">
        <div className="item-type">
          <span className="item-box">
            <Package size={25} />
          </span>
          <State value={item.status} />
        </div>
        <p className="material-id">
          {item.id} <span> / </span>
          {item.category}
        </p>
        <h2>{item.name}</h2>
        <p className="presentation">{item.presentation}</p>
        <div className="balances">
          <div>
            <label>Sistêmico</label>
            <strong>{fmt(item.system)}</strong>
            <span>unidades</span>
          </div>
          <div>
            <label>Físico</label>
            <strong>{fmt(item.physical)}</strong>
            <span>unidades</span>
          </div>
        </div>
        <div
          className={
            "discrepancy " + (item.system === item.physical ? "match" : "")
          }
        >
          <ClipboardCheck size={15} />
          <span>
            {item.system === item.physical
              ? "Saldos conferidos"
              : "Divergência de inventário"}
          </span>
          <b>{item.physical - item.system}</b>
        </div>
        <div className="item-actions">
          <button className="primary" onClick={() => openEditor("Entrada")}>
            <Plus size={16} />
            Registrar entrada
          </button>
          <button
            className="subtle-button"
            onClick={() => openEditor("Contagem")}
          >
            <NotebookPen size={16} />
            Registrar contagem
          </button>
        </div>
        <dl className="properties">
          <div>
            <dt>Localização</dt>
            <dd>{item.location}</dd>
          </div>
          <div>
            <dt>Unidade de medida</dt>
            <dd>Unidade</dd>
          </div>
          <div>
            <dt>Referência do saldo</dt>
            <dd>28 nov 2026</dd>
          </div>
        </dl>
        <div className="inspector-history">
          <h3>Última movimentação</h3>
          <div className="timeline-point">
            <span className="event-icon">
              <ArrowDownLeft size={16} />
            </span>
            <div>
              <b>
                {activity.find((e) => e.name === item.name)?.title ||
                  "Contagem física"}
              </b>
              <p>
                {activity.find((e) => e.name === item.name)?.source ||
                  "Conferência manual"}
              </p>
              <small>
                {activity.find((e) => e.name === item.name)?.time || "09h42"}
              </small>
            </div>
          </div>
        </div>
      </div>
      <footer className="inspector-foot">
        <CheckCheck size={14} />
        Dados ilustrativos da prévia
      </footer>
    </>
  );
  return (
    <div className="workspace-root" data-tone={tone}>
      <div className="demo-bar">
        <span>
          <span className="demo-dot" />
          Cyara · Estudo de interface
        </span>
        <div className="tone-picker" aria-label="Paleta de cores">
          {Object.entries(tones).map(([key, name]) => (
            <button
              key={key}
              aria-label={name}
              aria-pressed={tone === key}
              title={name}
              className={"tone tone-" + key}
              onClick={() => setTone(key)}
            >
              <i />
              {tone === key && <Check size={10} />}
            </button>
          ))}
        </div>
        <span className="demo-info">Prévia interativa</span>
      </div>
      <header className="global-header">
        <Logo />
        <span className="header-divider" />
        <button
          className="unit-switch"
          onClick={() => setNotice("Esta prévia apresenta a unidade Osasco.")}
        >
          <span className="hospital-icon">
            <Building2 size={15} />
          </span>
          Hospital Osasco
          <ChevronDown size={13} />
        </button>
        <span className="header-breadcrumb">Almoxarifado central</span>
        <button className="command-trigger" onClick={() => setCommand(true)}>
          <Search size={15} />
          <span>Buscar no Cyara</span>
          <kbd>⌘ K</kbd>
        </button>
        <span className="sync-status">
          <i />
          Sincronizado
        </span>
        <span className="avatar">MC</span>
      </header>
      <div className="workspace-layout">
        <nav className="navigation-rail" aria-label="Navegação principal">
          {[
            ["Operação", LayoutGrid],
            ["Materiais", Package],
            ["Recebimentos", ArrowDownToLine],
            ["Histórico", History],
          ].map(([name, Icon]) => (
            <button
              key={name}
              title={name}
              aria-label={name}
              aria-current={view === name ? "page" : undefined}
              onClick={() => {
                setView(name);
                setMobileDetail(false);
              }}
            >
              <Icon size={20} />
              <span>{name}</span>
            </button>
          ))}
          <button
            title="Sobre a prévia"
            aria-label="Sobre a prévia"
            className="rail-help"
            onClick={() =>
              setNotice(
                "Prévia visual. Os lançamentos ficam somente nesta sessão de demonstração.",
              )
            }
          >
            <LifeBuoy size={20} />
            <span>Ajuda</span>
          </button>
        </nav>
        <div className="main-workspace">
          <div className="workspace-heading">
            <div className="page-title">
              <h1>{view === "Operação" ? "Operação de estoque" : view}</h1>
              <span className="location-label">Osasco</span>
            </div>
            <div className="heading-actions">
              <button
                className="icon-button mobile-search"
                aria-label="Buscar material"
                onClick={() => setCommand(true)}
              >
                <Search size={20} />
              </button>
              <button
                className="text-button"
                onClick={() => {
                  setView("Materiais");
                  setSearch("");
                  setFilter("Todos");
                }}
              >
                <Package size={15} />
                <span>Consultar materiais</span>
              </button>
              <button
                className="primary small"
                onClick={() => {
                  setInspector(true);
                  setMobileDetail(true);
                  openEditor("Entrada");
                }}
              >
                <Plus size={15} />
                <span>Nova entrada</span>
              </button>
            </div>
          </div>
          {notice && (
            <div role="status" className="feedback">
              <CheckCheck size={16} />
              {notice}
              <button
                className="icon-button"
                aria-label="Fechar aviso"
                onClick={() => setNotice("")}
              >
                <X size={15} />
              </button>
            </div>
          )}
          {view === "Operação" ? (
            <VisualDashboard
              items={items}
              activity={activity}
              onNavigate={(name, status = "Todos", id) => {
                setView(name);
                setFilter(status);
                setSearch("");
                if (id) {
                  setSelected(id);
                  setInspector(true);
                  setMobileDetail(narrow);
                }
              }}
              onEntry={() => openEditor("Entrada")}
              onCount={() => openEditor("Contagem")}
              onSearch={() => {
                setFilter("Todos");
                setSearch("");
                setCommand(true);
              }}
            />
          ) : view === "Histórico" || view === "Recebimentos" ? (
            <section className="history-view">
              <div className="section-title">
                <h2>
                  {view === "Histórico"
                    ? "Movimentações registradas"
                    : "Entradas de material"}
                </h2>
                <span>Prévia de 28 de novembro</span>
              </div>
              <Activity
                rows={
                  view === "Recebimentos"
                    ? activity.filter((row) => row.type === "entry")
                    : activity
                }
              />
            </section>
          ) : (
            <>
              <section className="operation-summary">
                <div className="summary-intro">
                  <span className="summary-icon">
                    <ClipboardCheck size={20} />
                  </span>
                  <div>
                    <h2>{pending} materiais pedem sua atenção</h2>
                    <p>Conferência e disponibilidade do estoque.</p>
                  </div>
                </div>
                <div className="summary-metrics">
                  <span>
                    <b>4.483</b>cadastrados
                  </span>
                  <span>
                    <b>399</b>com saldo
                  </span>
                  <span className="to-review">
                    <b>{pending}</b>na prévia
                  </span>
                </div>
              </section>
              <div className="queue-tabs">
                <button
                  className={filter === "Todos" ? "active" : ""}
                  onClick={() => setFilter("Todos")}
                >
                  Todos os materiais<span>{items.length}</span>
                </button>
                <button
                  className={filter === "A conferir" ? "active" : ""}
                  onClick={() => setFilter("A conferir")}
                >
                  A conferir
                  <span>
                    {items.filter((i) => i.status === "A conferir").length}
                  </span>
                </button>
                <button
                  className={filter === "Crítico" ? "active" : ""}
                  onClick={() => setFilter("Crítico")}
                >
                  Críticos
                  <span>
                    {items.filter((i) => i.status === "Crítico").length}
                  </span>
                </button>
                <div className="queue-tools">
                  <button
                    className="icon-button"
                    aria-label="Filtrar pendências"
                    aria-pressed={filter === "A conferir"}
                    onClick={() =>
                      setFilter(
                        filter === "A conferir" ? "Todos" : "A conferir",
                      )
                    }
                  >
                    <SlidersHorizontal size={16} />
                  </button>
                  <button
                    className="icon-button"
                    aria-label="Alternar painel de detalhes"
                    aria-pressed={inspector}
                    onClick={() => setInspector(!inspector)}
                  >
                    <PanelRightOpen size={17} />
                  </button>
                </div>
              </div>
              <div className="queue-search">
                <Search size={15} />
                <input
                  aria-label="Buscar na lista"
                  placeholder="Filtrar por material ou código…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <span>{rows.length} materiais</span>
              </div>
              <div className="stock-heading">
                <span>Material</span>
                <span>Sistêmico</span>
                <span>Físico</span>
                <span>Situação</span>
                <span />
              </div>
              <div className="material-list">
                {rows.length ? (
                  rows.map((row) => (
                    <button
                      key={row.id}
                      className={
                        "material-row " +
                        (row.id === selected && inspector ? "chosen" : "")
                      }
                      onClick={() => select(row)}
                      aria-label={"Abrir " + row.name}
                    >
                      <div className="material-name">
                        <span className="list-box">
                          <Package size={19} />
                        </span>
                        <div>
                          <b>{row.name}</b>
                          <small>
                            {row.id}
                            <span /> {row.presentation}
                          </small>
                        </div>
                      </div>
                      <span className="row-qty">
                        <small>Sistêmico</small>
                        {fmt(row.system)}
                      </span>
                      <span className="row-qty">
                        <small>Físico</small>
                        {fmt(row.physical)}
                      </span>
                      <State value={row.status} />
                      <ChevronRight size={15} />
                    </button>
                  ))
                ) : (
                  <div className="empty">
                    <Search size={23} />
                    <h3>Nenhum material encontrado</h3>
                    <p>Altere o código ou limpe os filtros.</p>
                    <button
                      className="subtle-button"
                      onClick={() => {
                        setSearch("");
                        setFilter("Todos");
                      }}
                    >
                      Limpar filtros
                    </button>
                  </div>
                )}
              </div>
              <section className="recent">
                <div className="section-title">
                  <h2>Atividade recente</h2>
                  <button
                    className="text-button"
                    onClick={() => setView("Histórico")}
                  >
                    Ver histórico
                    <ArrowUpRight size={13} />
                  </button>
                </div>
                <Activity rows={activity.slice(0, 3)} />
              </section>
            </>
          )}
          <footer className="workspace-footer">
            <span>
              <CheckCheck size={13} />
              Prévia com dados ilustrativos
            </span>
            <span>28 de novembro de 2026</span>
          </footer>
        </div>
        {inspector && view !== "Operação" && (
          <aside className="inspector desktop-inspector">{inspect}</aside>
        )}
      </div>
      <Dialog.Root open={mobileDetail && narrow} onOpenChange={setMobileDetail}>
        <Dialog.Portal container={document.querySelector(".workspace-root")}>
          <Dialog.Overlay className="detail-overlay" />
          <Dialog.Content
            className="mobile-inspector"
            aria-describedby="mobile-detail-desc"
          >
            <Dialog.Title className="sr-only">
              Detalhes do material
            </Dialog.Title>
            <Dialog.Description id="mobile-detail-desc" className="sr-only">
              Consulta de saldos e registro de movimentos na prévia
            </Dialog.Description>
            {inspect}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <Dialog.Root open={command} onOpenChange={setCommand}>
        <Dialog.Portal container={document.querySelector(".workspace-root")}>
          <Dialog.Overlay className="dialog-overlay" />
          <Dialog.Content className="command-dialog">
            <Dialog.Title className="sr-only">Buscar no Cyara</Dialog.Title>
            <Dialog.Description className="sr-only">
              Localize um material pelo nome ou código
            </Dialog.Description>
            <div className="command-input">
              <Search size={20} />
              <input
                aria-label="Buscar material no Cyara"
                placeholder="Qual material você procura?"
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <Dialog.Close className="icon-button" aria-label="Fechar busca">
                <X size={16} />
              </Dialog.Close>
            </div>
            <p className="command-caption">Materiais</p>
            {rows.map((row) => (
              <button
                className="command-result"
                key={row.id}
                onClick={() => select(row)}
              >
                <Package size={18} />
                <span>
                  {row.name}
                  <small>{row.id}</small>
                </span>
                <ArrowRight size={16} />
              </button>
            ))}
            {rows.length === 0 && (
              <p className="no-result">
                Nenhuma correspondência. Tente outro código.
              </p>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <Dialog.Root open={editor} onOpenChange={setEditor}>
        <Dialog.Portal container={document.querySelector(".workspace-root")}>
          <Dialog.Overlay className="dialog-overlay editor-overlay" />
          <Dialog.Content className="entry-dialog">
            <Dialog.Title>
              {entryMode === "Entrada"
                ? "Registrar entrada"
                : "Registrar contagem"}
            </Dialog.Title>
            <Dialog.Description>
              {item.name}. Dados de demonstração.
            </Dialog.Description>
            <Dialog.Close
              className="icon-button dialog-close"
              aria-label="Fechar lançamento"
            >
              <X size={18} />
            </Dialog.Close>
            <form onSubmit={commit}>
              <div className="entry-type">
                {["Entrada", "Contagem"].map((name) => (
                  <button
                    type="button"
                    key={name}
                    aria-pressed={entryMode === name}
                    onClick={() => {
                      setEntryMode(name);
                      setAmount(
                        name === "Entrada" ? "50" : String(item.physical),
                      );
                    }}
                  >
                    {name === "Entrada" ? (
                      <Plus size={15} />
                    ) : (
                      <ClipboardCheck size={15} />
                    )}{" "}
                    {name}
                  </button>
                ))}
              </div>
              <label htmlFor="amount">
                {entryMode === "Entrada"
                  ? "Quantidade recebida"
                  : "Quantidade física contada"}
              </label>
              <input
                id="amount"
                type="number"
                min={entryMode === "Entrada" ? 1 : 0}
                max="1000000"
                step="1"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
              <div className="entry-preview">
                <div>
                  <span>
                    {entryMode === "Entrada"
                      ? "Saldo anterior"
                      : "Físico atual"}
                  </span>
                  <strong>
                    {fmt(entryMode === "Entrada" ? item.system : item.physical)}
                  </strong>
                </div>
                <ArrowRight size={18} />
                <div>
                  <span>
                    {entryMode === "Entrada"
                      ? "Novo saldo sistêmico"
                      : "Novo saldo físico"}
                  </span>
                  <strong>
                    {fmt(
                      entryMode === "Entrada"
                        ? item.system + Number(amount)
                        : Number(amount),
                    )}
                  </strong>
                </div>
              </div>
              <button className="primary full" type="submit">
                <Check size={17} />
                Confirmar {entryMode === "Entrada" ? "entrada" : "contagem"}
              </button>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
function Activity({ rows }) {
  return (
    <div className="activity-list">
      {rows.map((row, i) => (
        <div key={i} className="activity-row">
          <span
            className={"event-icon " + (row.type === "count" ? "count" : "")}
          >
            {row.type === "count" ? (
              <ClipboardCheck size={16} />
            ) : (
              <ArrowDownLeft size={16} />
            )}
          </span>
          <div>
            <b>{row.title}</b>
            <p>{row.name}</p>
          </div>
          <span
            className={
              "movement-value " + (row.type === "entry" ? "positive" : "")
            }
          >
            {row.value}
          </span>
          <time>{row.time}</time>
        </div>
      ))}
    </div>
  );
}
createRoot(document.getElementById("root")).render(
  <MotionConfig reducedMotion="user">
    <App />
  </MotionConfig>,
);
