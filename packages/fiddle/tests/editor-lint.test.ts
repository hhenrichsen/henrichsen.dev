// @vitest-environment jsdom
//
// Item 2: editor.ts previously registered `linter(() => [])` purely to get
// the lint StateField into existence for setDiagnostics() to target — but
// @codemirror/lint's own lintPlugin still schedules a real re-lint after its
// idle delay regardless, and dispatches whatever that source returns
// (always `[]`), clobbering whatever setDiagnostics() last pushed. This
// exercises a real EditorView (the bug only exists at that layer — an
// EditorState-only test can't see the ViewPlugin's setTimeout) across the
// real lint delay.
import { describe, it, expect } from "vitest";
import { createFiddleEditor } from "../src/editor";

// @codemirror/lint's default `delay` is 750ms.
const LINT_DELAY_MS = 750;

function waitPastLintDelay(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, LINT_DELAY_MS + 250));
}

describe("createFiddleEditor — pushed diagnostics survive the lint idle delay", () => {
  it("setDiagnostics() output is still present after the linter's own idle window passes", async () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const editor = createFiddleEditor({
      parent,
      doc: "const x = 1;\n",
      onChange: () => {},
    });

    editor.setDiagnostics([{ from: 6, to: 7, message: "test diagnostic", severity: "error" }]);

    const cmContent = parent.querySelector(".cm-content");
    expect(cmContent).toBeTruthy();

    await waitPastLintDelay();

    // Reach the lint marks the same way lintGutter()/the editor's own CSS
    // does: a diagnostic in CM6's lint state renders `cm-lintRange-*`
    // decorations. `linter(() => [])`'s idle re-lint would have dispatched
    // an empty diagnostic set by now and removed them.
    const marks = parent.querySelectorAll(".cm-lintRange-error, .cm-lintRange-warning");
    expect(marks.length).toBeGreaterThan(0);

    editor.destroy();
  }, 3000);
});
