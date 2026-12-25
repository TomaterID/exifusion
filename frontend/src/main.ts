/**
 * main — frontend entry point: wires the native host, UI, and workflow.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 */

import { createNativeHost, type NativeHost } from "./native";
import { createCancelToken, runWorkflow, type CancelToken } from "./app/workflow";
import { initUi, type Ui } from "./ui/render";
import "./styles/main.css";

const host: NativeHost = createNativeHost();
const ui: Ui = initUi(document);
let token: CancelToken = createCancelToken();
let reportPath: string | undefined;

ui.onCancel(() => {
  token.cancelled = true;
  void host.exifToolCancel();
});

ui.onReport(() => {
  if (reportPath) {
    void host.openPath(reportPath);
  }
});

ui.onClose(() => {
  void host.quit();
});

ui.onSelect(async () => {
  const picked = await host.selectDirectory();
  if (!picked) {
    return;
  }
  token = createCancelToken();
  void run({ root: picked });
});

void run({});

async function run(opts: { root?: string }): Promise<void> {
  const result = await runWorkflow(
    host,
    {
      onState: (s) => ui.setState(s),
      onProgress: (done, total, current) => ui.setProgress(done, total, current),
      onProvider: (provider) => ui.setProvider(provider),
    },
    token,
    opts,
  );
  if (result.reportPath) {
    reportPath = result.reportPath;
  }
  ui.showResult(result);
}
