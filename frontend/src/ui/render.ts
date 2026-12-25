/**
 * ui/render — minimal one-screen DOM projection of workflow state.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 *
 * Only this directory manipulates the DOM; workflow and provider modules never
 * import UI code.
 */

import type { WorkflowResult, WorkflowState } from "../app/workflow";
import type { ProviderId } from "../model/types";

const PROVIDER_LABEL: Record<ProviderId, string> = {
  google: "Google Takeout",
  facebook: "Facebook",
  icloud: "iCloud",
};

export interface Ui {
  setState(state: WorkflowState): void;
  setProgress(done: number, total: number, current?: string): void;
  /** Shows the detected export type explicitly during the run. */
  setProvider(provider: ProviderId): void;
  showResult(result: WorkflowResult): void;
  onCancel(handler: () => void): void;
  onSelect(handler: () => void): void;
  onReport(handler: () => void): void;
  onClose(handler: () => void): void;
}

const STATE_TEXT: Record<WorkflowState, string> = {
  initializing: "Initializing…",
  selecting: "Choose the extracted export folder…",
  scanning: "Scanning for photos and videos…",
  processing: "Restoring metadata…",
  cancelling: "Cancelling…",
  completed: "Done.",
  fatal: "Something went wrong.",
};

/** Builds the UI projection and binds its control handlers. */
export function initUi(doc: Document): Ui {
  const providerLine = must<HTMLParagraphElement>(doc, "#provider-line");
  const stateLine = must<HTMLParagraphElement>(doc, "#state-line");
  const progressWrap = must<HTMLElement>(doc, "#progress-wrap");
  const progressBar = must<HTMLElement>(doc, "#progress-bar");
  const progressText = must<HTMLParagraphElement>(doc, "#progress-text");
  const detail = must<HTMLParagraphElement>(doc, "#detail");
  const summary = must<HTMLElement>(doc, "#summary");
  const controls = must<HTMLElement>(doc, "#controls");
  const btnSelect = must<HTMLButtonElement>(doc, "#btn-select");
  const btnCancel = must<HTMLButtonElement>(doc, "#btn-cancel");
  const btnReport = must<HTMLButtonElement>(doc, "#btn-report");
  const btnClose = must<HTMLButtonElement>(doc, "#btn-close");

  let startedAt = 0;
  let activeState: WorkflowState = "initializing";

  function setControlsVisible(showSelect: boolean, showCancel: boolean, showReport: boolean, showClose: boolean) {
    toggle(btnSelect, showSelect);
    toggle(btnCancel, showCancel);
    toggle(btnReport, showReport);
    toggle(btnClose, showClose);
    toggle(controls, showSelect || showCancel || showReport || showClose);
  }

  return {
    setState(state) {
      activeState = state;
      stateLine.textContent = STATE_TEXT[state];
      stateLine.classList.remove("fatal", "ok");
      if (state === "fatal") {
        stateLine.classList.add("fatal");
      } else if (state === "completed") {
        stateLine.classList.add("ok");
      }
      toggle(progressWrap, state === "processing" || state === "cancelling");
      if (state !== "processing" && state !== "cancelling") {
        progressBar.style.width = "0%";
        progressText.textContent = "";
      }
      if (state === "processing") {
        startedAt = Date.now();
        setControlsVisible(false, true, false, false);
      } else if (state === "completed") {
        setControlsVisible(false, false, true, true);
      } else if (state === "fatal") {
        setControlsVisible(true, false, false, true);
      }
    },

    setProgress(done, total, current) {
      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
      progressBar.style.width = `${pct}%`;
      progressText.textContent = current
        ? `${done} of ${total} — ${current}`
        : `${done} of ${total}`;
      if (activeState === "processing") {
        const eta = estimateEta(startedAt, done, total);
        stateLine.textContent = eta
          ? `${STATE_TEXT.processing.replace(/…$/, "")} — ${eta}`
          : STATE_TEXT.processing;
      }
    },

    setProvider(provider) {
      providerLine.textContent = `Detected export: ${PROVIDER_LABEL[provider]}`;
      providerLine.classList.remove("hidden");
    },

    showResult(result) {
      if (result.state === "fatal") {
        detail.textContent = result.fatalMessage ?? "";
        summary.classList.add("hidden");
        return;
      }
      if (result.provider) {
        providerLine.textContent = `Detected export: ${PROVIDER_LABEL[result.provider]}`;
        providerLine.classList.remove("hidden");
      }
      detail.textContent = "";
      summary.classList.remove("hidden");
      summary.innerHTML = "";
      const table = doc.createElement("table");
      const rows: Array<[string, string]> = [];
      if (result.provider) {
        rows.push(["Export type", PROVIDER_LABEL[result.provider]]);
      }
      rows.push(
        ["Total media", String(result.total)],
        ["Restored", String(result.ok)],
        ["Skipped (nothing to restore)", String(result.skipped)],
        ["Errors", String(result.errors)],
        ["Cancelled", String(result.cancelled)],
      );
      for (const [label, value] of rows) {
        const tr = doc.createElement("tr");
        const th = doc.createElement("th");
        th.textContent = label;
        const td = doc.createElement("td");
        td.className = "num";
        td.textContent = value;
        tr.append(th, td);
        table.append(tr);
      }
      summary.append(table);
      if (result.reportPath) {
        const p = doc.createElement("p");
        p.className = "detail";
        p.textContent = `Report: ${result.reportPath}`;
        summary.append(p);
      }
    },

    onCancel(handler) {
      btnCancel.addEventListener("click", handler);
    },
    onSelect(handler) {
      btnSelect.addEventListener("click", handler);
    },
    onReport(handler) {
      btnReport.addEventListener("click", handler);
    },
    onClose(handler) {
      btnClose.addEventListener("click", handler);
    },
  };
}

/** Estimates remaining processing time from the per-item average so far. */
export function estimateEta(startedAt: number, done: number, total: number, now = Date.now()): string | null {
  if (startedAt <= 0 || done <= 0 || done >= total) {
    return null;
  }
  const elapsed = now - startedAt;
  if (elapsed <= 0) {
    return null;
  }
  const remaining = (elapsed / done) * (total - done);
  return formatEta(remaining);
}

/** Formats a millisecond duration as a short "time left" label. */
export function formatEta(ms: number): string {
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) {
    return "less than a minute left";
  }
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `~${min} min ${rem} s left` : `~${min} min left`;
}

function must<T extends HTMLElement>(doc: Document, selector: string): T {
  const el = doc.querySelector<T>(selector);
  if (!el) {
    throw new Error(`missing element: ${selector}`);
  }
  return el;
}

function toggle(el: HTMLElement, visible: boolean): void {
  el.classList.toggle("hidden", !visible);
}
