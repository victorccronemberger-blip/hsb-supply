import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import * as Dialog from "@radix-ui/react-dialog";
import {
  LayoutDashboard,
  Package,
  ArrowDownToLine,
  ClipboardCheck,
  History,
  Settings,
  Search,
  Plus,
  ChevronRight,
  ChevronDown,
  ArrowUpRight,
  ScanLine,
  Menu,
  X,
  Check,
  ArrowLeft,
  SlidersHorizontal,
  Building2,
  MoveDown,
  FileSpreadsheet,
  CheckCheck,
} from "lucide-react";
import "./style.css";

const themes = {
  amora: { name: "Amora", color: "#751c43" },
  mineral: { name: "Azul mineral", color: "#24576e" },
  neutral: { name: "Monocromático", color: "#303735" },
};
const source = [
  {
    code: "428303",
    name: "Curativo de espuma Proximel 10 × 10 cm",
    unit: "unidades",
    system: 150,
    physical: 130,
    status: "Conferir",
    category: "Curativos",
  },
  {
    code: "137758",
    name: "Agulha de aspiração 18G",
    unit: "unidades",
    system: 4400,
    physical: 4400,
    status: "Conferido",
    category: "Correlatos",
  },
  {
    code: "413313",
    name: "Aciclovir",
    unit: "unidades",
    system: 0,
    physical: 0,
    status: "Crítico",
    category: "Medicamentos",
  },
];
const nav = [
  ["Visão geral", LayoutDashboard],
  ["Estoque", Package],
  ["Recebimentos", ArrowDownToLine],
  ["Conferência", ClipboardCheck],
  ["Histórico", History],
];
function Mark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}
function Brand() {
  return (
    <div className="brand">
      <Mark />
      <span>Cyara</span>
    </div>
  );
}
function Badge({ status }) {
  return (
    <span
      className={
        "badge " +
        { Conferir: "attention", Conferido: "good", Crítico: "danger" }[status]
      }
    >
      <i />
      {status}
    </span>
  );
}
function EntryDialog({ item, onSave }) {
  const [open, setOpen] = useState(false),
    [qty, setQty] = useState("50");
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button className="primary">
          <Plus size={17} />
          Registrar entrada
        </button>
      </Dialog.Trigger>
      <Dialog.Portal container={document.querySelector(".design-root")}>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="entry-dialog">
          <Dialog.Title>Registrar entrada</Dialog.Title>
          <Dialog.Description>
            {item.name}. Simulação nesta prévia de design.
          </Dialog.Description>
          <Dialog.Close className="icon close" aria-label="Fechar">
            <X />
          </Dialog.Close>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSave(Number(qty));
              setOpen(false);
            }}
          >
            <label htmlFor="qty">Quantidade recebida</label>
            <input
              id="qty"
              type="number"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              min="1"
              max="1000000"
              required
            />
            <div className="equation">
              <div>
                Saldo sistêmico<strong>{item.system}</strong>
              </div>
              <Plus size={16} />
              <div>
                Entrada<strong>{qty || "0"}</strong>
              </div>
              <span>=</span>
              <div>
                Novo saldo<strong>{item.system + Number(qty)}</strong>
              </div>
            </div>
            <button className="primary full" type="submit">
              <Check size={18} />
              Confirmar entrada
            </button>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function Product({ mobile = false }) {
  const [active, setActive] = useState(mobile ? "Visão geral" : "Estoque"),
    [rows, setRows] = useState(source),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("Todos"),
    [detail, setDetail] = useState(null),
    [drawer, setDrawer] = useState(false),
    [notice, setNotice] = useState("");
  const item = rows.find((r) => r.code === detail);
  const list = rows.filter(
    (r) =>
      (filter === "Todos" || r.status === filter) &&
      (r.name + " " + r.code).toLowerCase().includes(search.toLowerCase()),
  );
  function save(qty) {
    setRows((old) =>
      old.map((row) =>
        row.code === item.code
          ? { ...row, system: row.system + qty, physical: row.physical + qty }
          : row,
      ),
    );
    setNotice("Entrada de " + qty + " registrada nesta simulação.");
  }
  return (
    <article className={"product " + (mobile ? "mobile" : "desktop")}>
      <aside className={drawer ? "drawer-open" : ""}>
        <Brand />
        <button className="workspace">
          <span className="workspace-icon">
            <Building2 size={17} />
          </span>
          <span>
            Hospital Osasco<small>Almoxarifado central</small>
          </span>
          <ChevronDown size={14} />
        </button>
        <nav aria-label={mobile ? "Navegação móvel" : "Navegação principal"}>
          {nav.map(([name, Icon]) => (
            <button
              key={name}
              className={active === name ? "selected" : ""}
              onClick={() => {
                setActive(name);
                setDetail(null);
                setDrawer(false);
              }}
            >
              <Icon size={18} />
              {name}
              {name === "Conferência" && <small>23</small>}
            </button>
          ))}
        </nav>
        <div className="aside-footer">
          <span className="avatar">MC</span>
          <span>
            Marcela<small>Operação de estoque</small>
          </span>
          <button
            className="icon"
            aria-label="Fechar menu"
            onClick={() => setDrawer(false)}
          >
            <X size={16} />
          </button>
        </div>
      </aside>
      <div className="product-body">
        <header className="app-header">
          {mobile ? (
            <>
              <Brand />
              <button
                className="icon"
                aria-label="Abrir navegação"
                onClick={() => setDrawer(!drawer)}
              >
                <Menu size={21} />
              </button>
            </>
          ) : (
            <>
              <span>
                Almoxarifado <ChevronRight size={13} /> <b>{active}</b>
              </span>
              <span className="header-right">
                <i className="live-dot" />
                Sincronizado <span className="avatar">MC</span>
              </span>
            </>
          )}
        </header>
        <main>
          {notice && (
            <div role="status" className="notice">
              <CheckCheck size={16} />
              {notice}
              <button
                className="icon"
                aria-label="Fechar aviso"
                onClick={() => setNotice("")}
              >
                <X size={14} />
              </button>
            </div>
          )}
          {item ? (
            <>
              <button className="back" onClick={() => setDetail(null)}>
                <ArrowLeft size={16} />
                Estoque
              </button>
              <div className="detail-heading">
                <span className="material-icon">
                  <Package size={24} />
                </span>
                <div>
                  <h2>{item.name}</h2>
                  <p>
                    Código {item.code} <span className="dot-sep" />{" "}
                    {item.category}
                  </p>
                </div>
              </div>
              <div className="balance">
                <div>
                  <span>Saldo sistêmico</span>
                  <strong>{item.system.toLocaleString("pt-BR")}</strong>
                  <small>{item.unit}</small>
                </div>
                <div>
                  <span>Saldo físico</span>
                  <strong>{item.physical.toLocaleString("pt-BR")}</strong>
                  <small>{item.unit}</small>
                </div>
              </div>
              <div className="difference">
                <ClipboardCheck size={17} />
                <span>Divergência de inventário</span>
                <b>{item.physical - item.system}</b>
              </div>
              <p className="last-update">Conferido em 28 nov 2026, às 09h42</p>
              <EntryDialog item={item} onSave={save} />
              <section className="movement">
                <h3>Histórico do material</h3>
                <Movement />
              </section>
            </>
          ) : active === "Histórico" ? (
            <>
              <div className="title-row">
                <h2>Histórico de movimentações</h2>
              </div>
              <Movement />
              <p className="helper">Movimentações ilustrativas da prévia.</p>
            </>
          ) : (
            <>
              <div className="title-row">
                <div>
                  <h2>
                    {active === "Visão geral"
                      ? "Visão geral"
                      : active === "Conferência"
                        ? "Conferência de estoque"
                        : active === "Recebimentos"
                          ? "Recebimentos"
                          : "Estoque"}
                  </h2>
                  <p>
                    Hospital Osasco <span className="dot-sep" /> 28 de novembro
                  </p>
                </div>
                {!mobile && (
                  <button
                    className="secondary"
                    onClick={() =>
                      setNotice(
                        "Na aplicação, o espelho é carregado pelo módulo de importação.",
                      )
                    }
                  >
                    <FileSpreadsheet size={16} />
                    Importar espelho
                  </button>
                )}
              </div>
              <div className="summary">
                <div>
                  <span>Materiais cadastrados</span>
                  <strong>4.483</strong>
                </div>
                <div>
                  <span>Com saldo informado</span>
                  <strong>399</strong>
                </div>
                <div>
                  <span>A conferir</span>
                  <strong>
                    23
                    <span className="summary-dot" />
                  </strong>
                </div>
              </div>
              {mobile && (
                <div className="mobile-action">
                  <span className="scan-symbol">
                    <ScanLine size={22} />
                  </span>
                  <div>
                    <b>Encontre um material</b>
                    <span>Use a etiqueta para consultar o estoque</span>
                  </div>
                  <button
                    className="icon"
                    aria-label="Consultar etiqueta"
                    onClick={() =>
                      setNotice(
                        "Nesta prévia, use a busca pelo código ou descrição.",
                      )
                    }
                  >
                    <ArrowUpRight size={22} />
                  </button>
                </div>
              )}
              <section className="stock-section">
                <div className="section-heading">
                  <h3>
                    {active === "Conferência"
                      ? "Materiais a conferir"
                      : "Materiais em estoque"}
                  </h3>
                  <span>{rows.length} na prévia</span>
                </div>
                <div className="list-tools">
                  <label className="search">
                    <Search size={17} />
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Buscar material ou código"
                      aria-label="Buscar material ou código"
                    />
                  </label>
                  <button
                    className="icon filter"
                    aria-label="Mostrar materiais a conferir"
                    aria-pressed={filter === "Conferir"}
                    onClick={() =>
                      setFilter(filter === "Conferir" ? "Todos" : "Conferir")
                    }
                  >
                    <SlidersHorizontal size={18} />
                  </button>
                </div>
                <div className="filter-tabs" aria-label="Filtrar materiais">
                  {["Todos", "Conferir", "Crítico"].map((name) => (
                    <button
                      key={name}
                      aria-pressed={filter === name}
                      className={filter === name ? "active" : ""}
                      onClick={() => setFilter(name)}
                    >
                      {name}
                      {name === "Conferir" && <span>1</span>}
                    </button>
                  ))}
                </div>
                {!mobile && (
                  <div className="list-head">
                    <span>Material</span>
                    <span>Sistêmico</span>
                    <span>Físico</span>
                    <span>Situação</span>
                    <span />
                  </div>
                )}
                <div className="stock-list">
                  {list.length ? (
                    list.map((row) => (
                      <button
                        className="stock-row"
                        key={row.code}
                        onClick={() => setDetail(row.code)}
                      >
                        <div className="row-name">
                          <span className="material-icon">
                            <Package size={19} />
                          </span>
                          <span>
                            <b>{row.name}</b>
                            <small>
                              {row.code} <span className="dot-sep" />
                              {row.category}
                            </small>
                          </span>
                        </div>
                        {mobile ? (
                          <div className="mobile-row-values">
                            <span>
                              Sistêmico{" "}
                              <b>{row.system.toLocaleString("pt-BR")}</b>
                            </span>
                            <span>
                              Físico{" "}
                              <b>{row.physical.toLocaleString("pt-BR")}</b>
                            </span>
                            <Badge status={row.status} />
                          </div>
                        ) : (
                          <>
                            <span className="qty">
                              {row.system.toLocaleString("pt-BR")}
                            </span>
                            <span className="qty">
                              {row.physical.toLocaleString("pt-BR")}
                            </span>
                            <Badge status={row.status} />
                            <ChevronRight size={16} />
                          </>
                        )}
                      </button>
                    ))
                  ) : (
                    <p className="empty">Nenhum material com esse filtro.</p>
                  )}
                </div>
              </section>
              <section className="movement">
                <div className="section-heading">
                  <h3>Movimentações recentes</h3>
                  <button
                    className="text-button"
                    onClick={() => setActive("Histórico")}
                  >
                    Ver histórico
                    <ChevronRight size={14} />
                  </button>
                </div>
                <Movement />
              </section>
            </>
          )}
        </main>
        <footer className="app-footer">
          <i className="live-dot" />
          Prévia de design com dados ilustrativos
        </footer>
      </div>
      {mobile && (
        <nav className="bottom-nav" aria-label="Atalhos">
          {[
            ["Visão geral", LayoutDashboard],
            ["Estoque", Package],
            ["Conferência", ScanLine],
            ["Histórico", History],
          ].map(([name, Icon]) => (
            <button
              className={active === name ? "selected" : ""}
              key={name}
              onClick={() => {
                setActive(name);
                setDetail(null);
              }}
            >
              <Icon size={20} />
              {name === "Visão geral" ? "Início" : name}
            </button>
          ))}
        </nav>
      )}
    </article>
  );
}
function Movement() {
  return (
    <div className="activity">
      <div>
        <span className="activity-icon">
          <MoveDown size={16} />
        </span>
        <span>
          <b>Entrada recebida</b>
          <small>Curativo de espuma Proximel</small>
        </span>
        <strong>+50</strong>
        <time>09h42</time>
      </div>
      <div>
        <span className="activity-icon neutral">
          <ClipboardCheck size={17} />
        </span>
        <span>
          <b>Contagem física</b>
          <small>Almoxarifado central</small>
        </span>
        <strong>130</strong>
        <time>08h17</time>
      </div>
    </div>
  );
}
function App() {
  const [theme, setTheme] = useState("amora"),
    [mode, setMode] = useState("Produto");
  return (
    <div data-theme={theme} className="design-root">
      <header className="presentation-header">
        <Brand />
        <span className="presentation-title">Design de produto</span>
        <div className="theme-switch" aria-label="Escolher identidade de cor">
          {Object.entries(themes).map(([key, value]) => (
            <button
              key={key}
              aria-pressed={theme === key}
              onClick={() => setTheme(key)}
            >
              <i style={{ background: value.color }} />
              {value.name}
            </button>
          ))}
        </div>
      </header>
      <div className="presentation-intro">
        <div>
          <h1>Uma interface para a operação.</h1>
          <p>Cyara. Gestão de materiais, recebimentos e conferência.</p>
        </div>
        <div className="mode-switch">
          {["Produto", "Componentes"].map((name) => (
            <button
              key={name}
              aria-pressed={mode === name}
              onClick={() => setMode(name)}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      {mode === "Produto" ? (
        <div className="stage">
          <section className="desktop-preview">
            <div className="preview-caption">
              <span>Visão de trabalho</span>
              <span>Desktop</span>
            </div>
            <Product />
          </section>
          <section className="mobile-preview">
            <div className="preview-caption">
              <span>A operação na mão</span>
              <span>Mobile</span>
            </div>
            <Product mobile />
          </section>
        </div>
      ) : (
        <section className="components-board">
          <div className="component-sample">
            <h2>Identidade</h2>
            <Brand />
            <div className="palette">
              {[
                "var(--brand)",
                "var(--brand-soft)",
                "var(--ink)",
                "#ffffff",
                "var(--canvas)",
              ].map((color, i) => (
                <div key={i}>
                  <i style={{ background: color }} />
                  <span>
                    {["Principal", "Apoio", "Texto", "Superfície", "Fundo"][i]}
                  </span>
                </div>
              ))}
            </div>
          </div>
          <div className="component-sample">
            <h2>Tipografia</h2>
            <h1>Gestão de materiais</h1>
            <p>Instrument Sans. Leitura, navegação e dados.</p>
            <strong className="type-numbers">100 + 50 = 150</strong>
          </div>
          <div className="component-sample">
            <h2>Ações e estados</h2>
            <div className="samples">
              <button className="primary">
                <Plus size={17} />
                Registrar entrada
              </button>
              <button className="secondary">
                <History size={17} />
                Ver histórico
              </button>
              <button className="primary" disabled>
                Salvando…
              </button>
            </div>
            <div className="samples">
              {["Conferido", "Conferir", "Crítico"].map((status) => (
                <Badge key={status} status={status} />
              ))}
            </div>
          </div>
          <div className="component-sample">
            <h2>Conferência</h2>
            <div className="balance">
              <div>
                <span>Saldo sistêmico</span>
                <strong>150</strong>
                <small>unidades</small>
              </div>
              <div>
                <span>Saldo físico</span>
                <strong>130</strong>
                <small>unidades</small>
              </div>
            </div>
            <div className="difference">
              <ClipboardCheck size={17} />
              <span>Divergência</span>
              <b>−20</b>
            </div>
          </div>
        </section>
      )}
      <footer className="presentation-footer">
        <span>
          Prévia interativa <span className="dot-sep" /> Dados ilustrativos
        </span>
        <span>Identidade {themes[theme].name}</span>
      </footer>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
