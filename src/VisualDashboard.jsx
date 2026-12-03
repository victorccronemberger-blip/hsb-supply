import React, { useId, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  ArrowUpRight,
  ChevronRight,
  Check,
  ChevronDown,
  Plus,
  ArrowRight,
} from "lucide-react";
import "./dashboard.css";
import { chartData, currentReceipts } from "./live-api.js";

export function SupplyGlyph({ kind = "delivery", className = "" }) {
  const id = useId().replaceAll(":", "");
  const shapes = {
    delivery: (
      <>
        <path d="m24 42 35-19 38 20-35 20z" fill="url(#TOP)" />
        <path d="m24 42 38 21v36L24 77z" fill="url(#LEFT)" />
        <path d="m62 63 35-20v35L62 99z" fill="url(#RIGHT)" />
        <path
          d="m39 34 38 21v15l-13 7V63L27 42z"
          fill="#d6e8ff"
          opacity=".76"
        />
        <path d="m31 72 17 9v4l-17-9z" fill="#d3e5ff" />
        <path d="m73 83 16-9v4l-16 9z" fill="#a4c9f5" />
        <path
          d="M85 23h20m-5-5 5 5-5 5"
          stroke="#a4c9f5"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    ),
    count: (
      <>
        <path d="m32 29 39-12 27 15-39 14z" fill="#c8e4f0" />
        <path d="m32 29 27 17v57L32 85z" fill="url(#LEFT)" />
        <path d="m59 46 39-14v57l-39 14z" fill="#82b2d1" />
        <path d="m44 24 10-3 26 15-10 4z" fill="#eaf5fc" />
        <path
          d="m68 55 22-8v5l-22 8zm0 13 22-8v5l-22 8zm0 13 13-5v5l-13 5z"
          fill="#eaf5fc"
        />
        <circle cx="91" cy="88" r="19" fill="#f4ce6c" />
        <path
          d="m82 88 6 6 12-13"
          fill="none"
          stroke="#7c5c21"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    ),
    scan: (
      <>
        <path d="m34 25 36-13 23 15v68l-36 14-23-16z" fill="#b4d9ee" />
        <path d="m34 25 23 15v69L34 93z" fill="url(#LEFT)" />
        <path d="m57 40 36-13v68l-36 14z" fill="url(#RIGHT)" />
        <path d="m63 47 24-9v47l-24 9z" fill="#edf7ff" />
        <path
          d="m68 56 3-1v22l-3 1zm6-2 2-1v22l-2 1zm5-2 4-1v22l-4 1z"
          fill="#426691"
        />
        <path
          className="glyph-scan-line"
          d="m58 72 36-13"
          stroke="#5ed4d4"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <path
          d="M73 91h6"
          stroke="#c0e0f3"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </>
    ),
    alert: (
      <>
        <path d="m25 39 33-17 38 20-34 18z" fill="#f3d48f" />
        <path d="m25 39 37 21v38L25 77z" fill="#b99550" />
        <path d="m62 60 34-18v38L62 98z" fill="#dfb563" />
        <path d="m45 29 37 21-12 6-37-21z" fill="#f8e8bf" />
        <circle cx="83" cy="34" r="18" fill="#f6d986" />
        <path
          d="M83 24v13"
          stroke="#8e6e22"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <circle cx="83" cy="44" r="2" fill="#8e6e22" />
      </>
    ),
  };
  const node = shapes[kind] || shapes.delivery;
  function rewrite(element) {
    if (!React.isValidElement(element)) return element;
    const props = {};
    if (element.props.fill?.startsWith("url("))
      props.fill = element.props.fill.replace("#", "#" + id);
    if (element.props.children)
      props.children = React.Children.map(element.props.children, rewrite);
    return React.cloneElement(element, props);
  }
  return (
    <svg
      className={"supply-glyph " + className}
      viewBox="0 0 120 120"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id + "TOP"} x2="0.8" y2="1">
          <stop stopColor="#bed8ff" />
          <stop offset="1" stopColor="#7ca7ee" />
        </linearGradient>
        <linearGradient id={id + "LEFT"} x2="1" y2="1">
          <stop stopColor="#568bdb" />
          <stop offset="1" stopColor="#2853a0" />
        </linearGradient>
        <linearGradient id={id + "RIGHT"} x2="0" y2="1">
          <stop stopColor="#78a8ef" />
          <stop offset="1" stopColor="#3d70bb" />
        </linearGradient>
      </defs>
      <ellipse cx="63" cy="106" rx="37" ry="5" fill="#2f5594" opacity=".09" />
      {rewrite(node)}
    </svg>
  );
}

function TrendChart({ liveState }) {
  const [period, setPeriod] = useState("Semana"),
    [focus, setFocus] = useState(5);
  const reduced = useReducedMotion();
  const liveChart = liveState ? chartData(liveState, period) : null;
  const series =
    liveChart?.series ||
    (period === "Semana"
      ? [
          [18, 32, 23, 41, 28, 46, 34],
          [11, 20, 18, 27, 24, 31, 28],
        ]
      : [
          [42, 59, 51, 78, 65, 92, 81],
          [30, 39, 44, 53, 49, 70, 64],
        ]);
  const labels =
    liveChart?.labels ||
    (period === "Semana"
      ? ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"]
      : ["1–4", "5–8", "9–12", "13–16", "17–20", "21–24", "25–28"]);
  const max = liveChart
    ? Math.max(3, Math.ceil(Math.max(...series.flat()) / 3) * 3)
    : period === "Semana"
      ? 60
      : 120;
  const point = (v, i) => [40 + i * 76, 166 - (v / max) * 138];
  const path = (values) =>
    values.map((v, i) => point(v, i).join(",")).join(" ");
  return (
    <section className="ds-trend">
      <header>
        <div>
          <h2>Movimentação do estoque</h2>
          <span>Registros por período</span>
        </div>
        <div className="period-control">
          {["Semana", "Mês"].map((value) => (
            <button
              key={value}
              aria-pressed={period === value}
              onClick={() => setPeriod(value)}
            >
              {value}
            </button>
          ))}
        </div>
      </header>
      <div className="chart-key">
        <span>
          <i />
          Entradas<b>{series[0][focus]}</b>
        </span>
        <span>
          <i />
          Conferências<b>{series[1][focus]}</b>
        </span>
        <small>{labels[focus]}</small>
      </div>
      <div className="trend-plot">
        <svg
          viewBox="0 0 540 198"
          role="img"
          aria-label={
            "Entradas e conferências. " +
            labels[focus] +
            ": " +
            series[0][focus] +
            " entradas, " +
            series[1][focus] +
            " conferências."
          }
        >
          <defs>
            <linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="#a8c5f1" stopOpacity=".42" />
              <stop offset="1" stopColor="#a8c5f1" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0, 1, 2, 3].map((i) => (
            <g key={i}>
              <line
                x1="36"
                x2="512"
                y1={28 + i * 46}
                y2={28 + i * 46}
                stroke="#e9eef5"
                strokeDasharray="3 5"
              />
              <text x="9" y={31 + i * 46}>
                {max - (i * max) / 3}
              </text>
            </g>
          ))}
          <motion.polygon
            key={period + "area"}
            points={"40,170 " + path(series[0]) + " 496,170"}
            fill="url(#areaFill)"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: reduced ? 0 : 0.45 }}
          />
          <motion.polyline
            key={period}
            points={path(series[0])}
            fill="none"
            stroke="#4f78c8"
            strokeWidth="2.6"
            strokeLinejoin="round"
            strokeLinecap="round"
            initial={{ pathLength: reduced ? 1 : 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: reduced ? 0 : 0.75, ease: "easeOut" }}
          />
          <polyline
            points={path(series[1])}
            fill="none"
            stroke="#79b6bb"
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <line
            x1={40 + focus * 76}
            x2={40 + focus * 76}
            y1="24"
            y2="171"
            stroke="#b1c2dc"
            strokeDasharray="3 4"
          />
          {series.map((values, j) => {
            const [cx, cy] = point(values[focus], focus);
            return (
              <circle
                key={j}
                cx={cx}
                cy={cy}
                r="4"
                fill={j ? "#79b6bb" : "#4f78c8"}
                stroke="#fff"
                strokeWidth="2"
              />
            );
          })}
          {labels.map((label, i) => (
            <text
              key={label}
              x={40 + i * 76}
              y="192"
              textAnchor="middle"
              className={i === focus ? "active-tick" : ""}
            >
              {label}
            </text>
          ))}
        </svg>
        <div className="chart-hits">
          {labels.map((label, i) => (
            <button
              key={label}
              aria-label={"Ver " + label}
              onPointerEnter={() => setFocus(i)}
              onFocus={() => setFocus(i)}
              onClick={() => setFocus(i)}
            />
          ))}
        </div>
      </div>
      <footer>
        {liveState
          ? "Registros conhecidos no período"
          : "Valores ilustrativos da prévia"}
      </footer>
    </section>
  );
}
export default function VisualDashboard({
  items,
  activity,
  onNavigate,
  onEntry,
  onCount,
  onSearch,
  liveState,
  canWrite = true,
}) {
  const total = liveState
      ? items.filter((i) => i.monitored).length
      : items.length,
    checked = liveState
      ? items.filter((i) => i.monitored && !i.validation).length
      : items.filter((i) => i.status === "Conferido").length,
    critical = items.filter((i) => i.status === "Crítico").length;
  const pending = items.filter((i) =>
    liveState ? i.validation : i.status === "A conferir",
  );
  const receipts = liveState ? currentReceipts(liveState) : [];
  const lastDay = receipts
    .map((r) => r.day)
    .sort()
    .at(-1);
  const lastCount = receipts.filter((r) => r.day === lastDay).length;
  const angle = total ? (checked / total) * 360 : 0;
  const available = liveState
    ? items.filter((i) => i.monitored && !i.critical && !i.validation).length
    : checked;
  const review = liveState
    ? items.filter((i) => i.monitored && !i.critical && i.validation).length
    : pending.length;
  return (
    <div className="visual-dashboard">
      <div className="visual-overview">
        <motion.button
          className="overview-feature"
          onClick={() => onNavigate("Recebimentos")}
          whileHover={{ y: -3 }}
          whileTap={{ scale: 0.985 }}
        >
          <div>
            <span className="feature-label">
              <span />
              Recebimentos da manobra
            </span>
            <strong>
              {liveState ? lastCount : 155}
              <span>registros</span>
            </strong>
            <p>
              {liveState
                ? lastDay
                  ? "Manobras de " + lastDay.split("-").reverse().join("/")
                  : "Nenhuma manobra importada"
                : "Manobra de 25 de novembro"}
            </p>
            <span className="feature-link">
              Ver recebimentos
              <ArrowUpRight size={14} />
            </span>
          </div>
          <SupplyGlyph kind="delivery" />
        </motion.button>
        <button
          className="overview-progress"
          onClick={() => onNavigate("Materiais", "A conferir")}
        >
          <div className="overview-small-head">
            <span>{liveState ? "Validação preventiva" : "Conferência"}</span>
            <ArrowUpRight size={15} />
          </div>
          <div className="progress-center">
            <div
              className="status-ring"
              role="img"
              aria-label={
                checked +
                " de " +
                total +
                (liveState
                  ? " referências recentes"
                  : " materiais conferidos na prévia")
              }
              style={{
                background:
                  "conic-gradient(#6388d0 0deg " +
                  angle +
                  "deg,#eaf0f8 " +
                  angle +
                  "deg 360deg)",
              }}
            >
              <span>
                <b>
                  {checked}
                  <small>/{total}</small>
                </b>
                <Check size={16} />
              </span>
            </div>
            <div>
              <strong>{total - checked}</strong>
              <span>para conferir</span>
            </div>
          </div>
          <span className="overview-caption">
            {liveState
              ? "Monitorados com referência recente"
              : "Materiais da demonstração"}
          </span>
        </button>
        <button
          className="overview-alert"
          onClick={() => onNavigate("Materiais", "Crítico")}
        >
          <div className="overview-small-head">
            <span>Atenção no estoque</span>
            <ArrowUpRight size={15} />
          </div>
          <div className="alert-center">
            <SupplyGlyph kind="alert" />
            <div>
              <strong>{critical}</strong>
              <span>material crítico</span>
            </div>
          </div>
          <span className="overview-caption">Conferir disponibilidade</span>
        </button>
      </div>
      <section className="action-dock" aria-label="Ações principais">
        <motion.button
          whileHover={{ y: -3 }}
          whileTap={{ scale: 0.98 }}
          onClick={onSearch}
        >
          <span className="glyph-tile scan">
            <SupplyGlyph kind="scan" />
          </span>
          <span>
            <b>Buscar material</b>
            <small>Por código, P12 ou nome</small>
          </span>
          <ChevronRight size={15} />
        </motion.button>
        <motion.button
          whileHover={{ y: -3 }}
          whileTap={{ scale: 0.98 }}
          onClick={onEntry}
          disabled={!canWrite}
        >
          <span className="glyph-tile">
            <SupplyGlyph kind="delivery" />
          </span>
          <span>
            <b>Registrar entrada física</b>
            <small>Lançamento manual</small>
          </span>
          <ChevronRight size={15} />
        </motion.button>
        <motion.button
          whileHover={{ y: -3 }}
          whileTap={{ scale: 0.98 }}
          onClick={onCount}
          disabled={!canWrite}
        >
          <span className="glyph-tile">
            <SupplyGlyph kind="count" />
          </span>
          <span>
            <b>Contar estoque</b>
            <small>Atualizar saldo físico</small>
          </span>
          <ChevronRight size={15} />
        </motion.button>
      </section>
      <div className="dashboard-analysis">
        <TrendChart liveState={liveState} />
        <section className="ds-availability">
          <header>
            <h2>Situação do estoque</h2>
            <span>
              {liveState ? "Materiais monitorados" : "Materiais da prévia"}
            </span>
          </header>
          <div className="stack-illustration" aria-hidden="true">
            <div />
            <div />
            <div />
            <span>
              <Check size={18} />
            </span>
          </div>
          <div className="availability-values">
            <span>
              <i />
              <b>{available}</b>
              {liveState ? "Referência recente" : "Conferidos"}
            </span>
            <span>
              <i />
              <b>{review}</b>A conferir
            </span>
            <span>
              <i />
              <b>{critical}</b>Críticos
            </span>
          </div>
          <div
            className="segmented-stock"
            role="img"
            aria-label={
              available +
              (liveState ? " com referência recente, " : " conferidos, ") +
              review +
              " a conferir, " +
              critical +
              " críticos"
            }
          >
            <i style={{ flex: available }} />
            <i style={{ flex: review }} />
            <i style={{ flex: critical }} />
          </div>
        </section>
      </div>
      <section className="dashboard-bottom">
        <div className="visual-pendencies">
          <header>
            <h2>Materiais a conferir</h2>
            <button onClick={() => onNavigate("Materiais", "A conferir")}>
              Ver todas
              <ArrowUpRight size={13} />
            </button>
          </header>
          {pending.slice(0, 3).map((item) => (
            <button
              key={item.id}
              onClick={() => onNavigate("Materiais", "A conferir", item.id)}
            >
              <span className="mini-glyph">
                <SupplyGlyph kind="count" />
              </span>
              <span>
                <b>{item.name}</b>
                <small>{item.id}</small>
              </span>
              <div className="small-diff">
                <strong>
                  {!item.physicalUncounted && Number.isFinite(item.physical) &&
                  Number.isFinite(item.system)
                    ? item.physical - item.system
                    : "—"}
                </strong>
                <small>{item.physicalUncounted ? "Físico não conferido" : "diferença"}</small>
              </div>
              <ChevronRight size={14} />
            </button>
          ))}
          {!pending.length && (
            <p className="mini-subcopy">
              Nenhuma conferência preventiva pendente.
            </p>
          )}
        </div>
        <div className="visual-feed">
          <header>
            <h2>Últimas movimentações</h2>
            <button onClick={() => onNavigate("Histórico")}>
              Ver histórico
              <ArrowUpRight size={13} />
            </button>
          </header>
          {activity.slice(0, 2).map((event, i) => (
            <div className="feed-row" key={i}>
              <span
                className={
                  "feed-dot " + (event.type === "count" ? "count" : "")
                }
              >
                <Check size={13} />
              </span>
              <div>
                <b>{event.title}</b>
                <small>{event.name}</small>
                {event.by && <small>Por {event.by}</small>}
              </div>
              <span className="feed-value">
                {event.value}
                <small>{event.time}</small>
              </span>
            </div>
          ))}
          {!activity.length && (
            <p className="mini-subcopy">
              As próximas movimentações aparecerão aqui.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
