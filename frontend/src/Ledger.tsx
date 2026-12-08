import { useEffect, useRef, useState, type ReactNode } from "react";
import { quarterName } from "./bondTerms";
import type { SentTx } from "./chain";
import type { FlowStepId } from "./demoFlow";

/** A transaction the page sent, with the step and quarter it belongs to. */
export interface TxEntry extends SentTx {
  id: number;
  step: FlowStepId;
  /** The step's name on the rail when this was sent. */
  stepTitle: string;
  /** Zero-based quarter the transaction acts on. `null` for the issue and the redemption. */
  period: number | null;
}

type IconName = "check" | "cross" | "dash" | "copy" | "up" | "chevron" | "arrow" | "mark";

const ICON_PATHS: Record<IconName, string> = {
  check: "M3.5 8.5l3 3 6-7",
  cross: "M4 4l8 8M12 4l-8 8",
  dash: "M4 8h8",
  copy: "M6 6V3.5h6.5V10H10M3.5 6H10v6.5H3.5z",
  up: "M8 13V3M4 7l4-4 4 4",
  chevron: "M4 6l4 4 4-4",
  arrow: "M3 8h10M9 4l4 4-4 4",
  mark: "M8 2.5l5.5 5.5L8 13.5 2.5 8z",
};

/** One stroke family, drawn in the text colour. Decorative: the text beside it carries the meaning. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path d={ICON_PATHS[name]} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** `4xK2abcd…9fQ1wxyz`. The ends are what a reader compares. */
export function middle(value: string, keep = 8): string {
  if (value.length <= keep * 2 + 1) {
    return value;
  }
  return `${value.slice(0, keep)}…${value.slice(-keep)}`;
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // No clipboard permission, or not a secure context. Try the selection route.
  }
  const focused = document.activeElement;
  const area = document.createElement("textarea");
  area.value = value;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  if (focused instanceof HTMLElement) {
    focused.focus();
  }
  return copied;
}

/**
 * A signature, address, or hash: monospace, cut in the middle, with the full
 * value in the tooltip and on the copy button. `full` keeps every character,
 * for the two hashes an auditor compares by eye.
 */
export function Sig({
  value,
  name,
  full = false,
  keep = 8,
}: {
  value: string;
  name: string;
  full?: boolean;
  /** Characters kept at each end of the shortened value. */
  keep?: number;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
      }
    },
    [],
  );

  async function copy() {
    if (!(await copyText(value))) {
      return;
    }
    setCopied(true);
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
    }
    timer.current = window.setTimeout(() => setCopied(false), 1400);
  }

  return (
    <span className={full ? "sig sig-full" : "sig"}>
      <code title={value}>{full ? value : middle(value, keep)}</code>
      <button type="button" className="copy" aria-label={`${name} 복사`} onClick={() => void copy()}>
        <Icon name={copied ? "check" : "copy"} />
      </button>
      <span className="sr-only" role="status">
        {copied ? "복사됨" : ""}
      </span>
    </span>
  );
}

/** Label and value rows. The label column is fixed so values line up down the panel. */
export function Kv({
  children,
  label,
  stacked = false,
}: {
  children: ReactNode;
  label?: string;
  /** Label above the value, so a 64-character hash keeps one line. */
  stacked?: boolean;
}) {
  return (
    <dl className={stacked ? "kv kv-stacked" : "kv"} aria-label={label}>
      {children}
    </dl>
  );
}

export function KvRow({ k, children, tone }: { k: ReactNode; children: ReactNode; tone?: "met" | "step" }) {
  return (
    <div className={tone === undefined ? "kv-row" : `kv-row kv-${tone}`}>
      <dt>{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const LAYER_LABEL: Record<SentTx["layer"], string> = { l1: "L1", channel: "채널" };

/** The transactions one step sent. Steps that act on quarters name the quarter on each row. */
export function TxList({ entries }: { entries: TxEntry[] }) {
  if (entries.length === 0) {
    return null;
  }
  const quartered = entries.some((entry) => entry.period !== null);
  return (
    <section className="tx" aria-label="이 단계의 TX">
      <h3 className="sr-only">TX</h3>
      <ul className={quartered ? "tx-list tx-quartered" : "tx-list"}>
        {entries.map((entry) => (
          <li key={entry.id}>
            <span className={`layer layer-${entry.layer}`}>{LAYER_LABEL[entry.layer]}</span>
            {quartered ? (
              <span className="tx-quarter">{entry.period === null ? "" : quarterName(entry.period)}</span>
            ) : null}
            <span className="tx-label" title={entry.label}>
              {entry.label}
            </span>
            <Sig value={entry.signature} name={`${txName(entry)} TX`} keep={quartered ? 5 : 8} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** `3분기 pay_coupon`: what tells one copy button from the next in a list of like rows. */
function txName(entry: TxEntry): string {
  return entry.period === null ? entry.label : `${quarterName(entry.period)} ${entry.label}`;
}

/** `발행`, `3분기 이자`, `KPI 보고 · 12분기`: where in the run a transaction was sent. */
function txPlace(entry: TxEntry): string {
  if (entry.period === null) {
    return entry.stepTitle;
  }
  if (entry.step === "early" || entry.step === "late") {
    return `${quarterName(entry.period)} 이자`;
  }
  return `${entry.stepTitle} · ${quarterName(entry.period)}`;
}

/** Every transaction this tab sent, newest first, behind one bar at the foot of the desk. */
export function TxLog({ entries }: { entries: TxEntry[] }) {
  const [open, setOpen] = useState(false);
  const latest = entries.length === 0 ? null : entries[entries.length - 1];
  return (
    <section className="txlog" aria-label="TX 로그">
      <div className="txlog-bar">
        <button
          type="button"
          className="txlog-toggle"
          aria-expanded={open}
          aria-controls="txlog-list"
          onClick={() => setOpen((current) => !current)}
        >
          <Icon name="chevron" />
          TX 로그 <b>{entries.length}</b>
        </button>
        {latest === null ? (
          <span className="txlog-empty">보낸 TX 없음</span>
        ) : (
          <span className="txlog-latest">
            <span className={`layer layer-${latest.layer}`}>{LAYER_LABEL[latest.layer]}</span>
            <span className="txlog-step">{txPlace(latest)}</span>
            <span className="tx-label" title={latest.label}>
              {latest.label}
            </span>
            <Sig value={latest.signature} name="최근 TX" />
          </span>
        )}
      </div>
      <ol id="txlog-list" className="txlog-list" hidden={!open} reversed>
        {[...entries].reverse().map((entry) => (
          <li key={entry.id}>
            <span className="txlog-n">{entry.id}</span>
            <span className="txlog-step">{txPlace(entry)}</span>
            <span className={`layer layer-${entry.layer}`}>{LAYER_LABEL[entry.layer]}</span>
            <span className="tx-label" title={entry.label}>
              {entry.label}
            </span>
            <Sig value={entry.signature} name={`${txName(entry)} TX`} keep={6} />
          </li>
        ))}
      </ol>
    </section>
  );
}

export function formatRemaining(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

/**
 * A wait on the chain clock: the label, the seconds left, and a bar that
 * drains. At zero it says the page is waiting for the next poll.
 */
export function Countdown({
  id,
  label,
  remaining,
  total,
}: {
  id?: string;
  label: string;
  remaining: number;
  total: number;
}) {
  const fraction = Math.max(0, Math.min(1, remaining / total));
  return (
    <div className="countdown" id={id} role="timer" aria-label={label}>
      <p className="countdown-k">{label}</p>
      <p className="countdown-v">{remaining > 0 ? formatRemaining(remaining) : "확인 중"}</p>
      <div className="countdown-bar" aria-hidden="true">
        <i style={{ transform: `scaleX(${fraction})` }} />
      </div>
    </div>
  );
}

/** The chain clock between polls: the last sample plus the wall seconds since. */
export function useChainNow(clock: number | null): number | null {
  const [now, setNow] = useState<number | null>(clock);

  useEffect(() => {
    if (clock === null) {
      setNow(null);
      return;
    }
    const sampledAt = Date.now();
    const tick = () => {
      const next = clock + Math.floor((Date.now() - sampledAt) / 1000);
      setNow((current) => (current === next ? current : next));
    };
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [clock]);

  return now;
}

export function formatUnix(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace(".000Z", "Z");
}
