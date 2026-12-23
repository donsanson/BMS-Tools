// The window that shows a screenshot of the Menta editor next to what was read from it: a person completes and compares.
import { html, render, qs } from "../../core/dom.js";
import { icon } from "../../core/icons.js";
import { readPicture } from "./picture.js";
import { convertAll } from "./results.js";

const NAME = /^\w{1,27}$/;
const escaped = (text) => text.replace(/[?]/g, "\\?");
/** A name or an open item of the list, as a whole word. */
const wordOf = (text) => new RegExp(`(?<![\\w?])${escaped(text)}(?![\\w?])`, "gi");
/** Where the open items of a list stand. The ? of a formula is a choice, unless it stands alone. */
const openPlaces = (list) => {
  const text = list.replace(/#.*|\{(?!\?\})[^{}]*\}/g, (part) => " ".repeat(part.length));
  return [...text.matchAll(/\?/g)].map((m) => m.index);
};

export const template = () =>
  html`<dialog class="drawer sf-review" id="sf-picture" aria-labelledby="sf-picture-h">
    <div class="drawer-head">
      <h3 id="sf-picture-h"></h3>
      <button class="btn btn-ghost btn-icon" id="sf-picture-close" aria-label="Close without a list">${icon("x")}</button>
    </div>
    <div class="drawer-body" id="sf-picture-body"></div>
  </dialog>`;

async function pixelsOf(file) {
  const bitmap = await createImageBitmap(file, { colorSpaceConversion: "none" });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const paper = canvas.getContext("2d");
  paper.fillStyle = "#fff";
  paper.fillRect(0, 0, bitmap.width, bitmap.height);
  paper.drawImage(bitmap, 0, 0);
  return { bitmap, image: paper.getImageData(0, 0, bitmap.width, bitmap.height) };
}

/** The picture with the number of each block under it, and a frame around the one asked about. */
function drawPicture(canvas, bitmap, blocks, chosen) {
  const paper = canvas.getContext("2d");
  const style = getComputedStyle(canvas);
  const color = (name) => style.getPropertyValue(name).trim();
  paper.drawImage(bitmap, 0, 0);
  paper.font = `600 12px ${style.fontFamily}`;
  paper.textBaseline = "middle";
  for (const b of blocks) {
    const text = String(b.n);
    const width = paper.measureText(text).width + 8;
    paper.fillStyle = color("--brand-800");
    paper.fillRect(b.px, b.py + b.h + 1, width, 15);
    paper.fillStyle = color("--surface");
    paper.fillText(text, b.px + 4, b.py + b.h + 9);
    if (b.n !== chosen) continue;
    paper.strokeStyle = color("--brand-500");
    paper.lineWidth = 4;
    paper.strokeRect(b.px - 5, b.py - 5, b.w + 10, b.h + 10);
  }
}

/**
 * @param {Element} root holds the `template`
 * @param {(name: string, text: string) => void} onList gets the finished list
 * @returns {(file: File) => Promise<void>} shows a picture; the promise ends when the window closes
 */
export function createPictureWindow(root, onList) {
  const dialog = qs(root, "#sf-picture");
  const $ = (s) => qs(dialog, s);
  $("#sf-picture-close").addEventListener("click", () => dialog.close());

  function showProblem(problem) {
    render(
      $("#sf-picture-body"),
      html`<div class="alert error">
          ${icon("alert")}
          <div><strong>This picture cannot be read.</strong> ${problem}</div>
        </div>
        <p>For a drawing or a photo: write a list of its blocks, see “Make a program from a drawing or a screenshot” on the page.</p>`,
    );
  }

  function showReading({ blocks, questions, list }, bitmap, name) {
    const typeOf = (n) => blocks.find((b) => b.n === n)?.type || "Block";
    render(
      $("#sf-picture-body"),
      html`<div class="sf-compare">
        <section class="sf-seen">
          <h4>Picture</h4>
          <div
            class="sf-canvas"
            tabindex="0"
            role="group"
            aria-label="The picture, with a number under each block; scroll to see all of it"
          >
            <canvas width="${bitmap.width}" height="${bitmap.height}"></canvas>
          </div>
        </section>
        <section class="sf-read">
          <h4>${questions.length ? "To complete or check" : "Nothing is open"}</h4>
          ${
            questions.length
              ? html`<ul class="sf-questions">
                  ${questions.map(
                    (q, i) =>
                      html`<li>
                        ${
                          q.n
                            ? html`<button class="btn" data-show="${q.n}" aria-label="Show block ${q.n} in the picture">
                                ${q.n} ${typeOf(q.n)}
                              </button>`
                            : icon("alert")
                        }
                        <div>
                          <span id="sf-q${i}">${q.text}</span>
                          ${
                            q.name
                              ? html`<input
                                  class="input"
                                  data-name="${q.n}"
                                  aria-labelledby="sf-q${i}"
                                  value="${blocks.find((b) => b.n === q.n).name.text}"
                                  maxlength="27"
                                  spellcheck="false"
                                  autocomplete="off"
                                />`
                              : ""
                          }
                        </div>
                      </li>`,
                  )}
                </ul>`
              : ""
          }
          <h4><label for="sf-picture-list">List of blocks and wires</label></h4>
          <p class="muted">
            Every <code>?</code> is open: put the right value or name there. A line <code>? = ?</code> stands for something that is not in
            the picture: complete it, or delete it.
          </p>
          <textarea class="input sf-list-text" id="sf-picture-list" spellcheck="false" wrap="off"></textarea>
          <label class="check"
            ><input type="checkbox" id="sf-compared" /><span
              ><strong>I compared the list with the picture</strong
              ><small>Names, settings, formulas and where each wire goes. Limits of inputs and notes are not in a picture.</small></span
            ></label
          >
          <div class="sf-files">
            <button class="btn btn-primary" id="sf-use" disabled>${icon("check")}Use this list</button>
            <p class="sf-status" id="sf-picture-status" role="status" aria-live="polite"></p>
          </div>
        </section>
      </div>`,
    );
    const area = $("#sf-picture-list");
    const say = (text, isError = false) => {
      $("#sf-picture-status").textContent = text;
      $("#sf-picture-status").classList.toggle("is-error", isError);
    };
    const showOpen = () => {
      const n = openPlaces(area.value).length;
      say(n ? `${n} open ${n === 1 ? "place" : "places"} in the list.` : "No open place in the list.");
    };
    area.value = `Program: ${name}\n\n${list}`;
    showOpen();
    area.addEventListener("input", showOpen);
    const canvas = $("canvas");
    drawPicture(canvas, bitmap, blocks);

    for (const button of dialog.querySelectorAll("[data-show]"))
      button.addEventListener("click", () => {
        const b = blocks.find((x) => x.n === Number(button.dataset.show));
        drawPicture(canvas, bitmap, blocks, b.n);
        const box = canvas.parentElement;
        box.scrollTo(b.px + b.w / 2 - box.clientWidth / 2, b.py + b.h / 2 - box.clientHeight / 2);
      });
    for (const field of dialog.querySelectorAll("[data-name]")) {
      let now = blocks.find((b) => b.n === Number(field.dataset.name)).listName;
      field.addEventListener("change", () => {
        const wanted = field.value.trim();
        const isNew = wanted.toLowerCase() !== now.toLowerCase();
        const isTaken = isNew && wordOf(wanted).test(area.value.replace(/\{[^{}]*\}/g, ""));
        const isGood = NAME.test(wanted) && !isTaken;
        field.setAttribute("aria-invalid", String(!isGood));
        if (!isGood)
          return say(isTaken ? `"${wanted}" is in the list already.` : "A name has letters, digits and _, at most 27 characters.", true);
        area.value = area.value.replace(wordOf(now), wanted);
        now = wanted;
        showOpen();
      });
    }
    $("#sf-compared").addEventListener("change", (e) => ($("#sf-use").disabled = !e.target.checked));
    const select = (start, end) => {
      area.focus();
      area.setSelectionRange(start, end);
    };
    $("#sf-use").addEventListener("click", async () => {
      const open = openPlaces(area.value);
      if (open.length) {
        say(`Complete the ${open.length === 1 ? "open place" : `${open.length} open places`} first.`, true);
        return select(open[0], open[0] + 1);
      }
      $("#sf-use").disabled = true;
      say("Checking the list…");
      const file = { name: `${name}.txt`, bytes: new TextEncoder().encode(area.value) };
      const [row] = await convertAll([file]);
      if (!dialog.open || !area.isConnected) return;
      $("#sf-use").disabled = !$("#sf-compared").checked;
      if (row?.files.length) {
        onList(file.name, area.value);
        return dialog.close();
      }
      say(row?.details || "This is not a list of blocks.", true);
      const line = Number(/^Line (\d+)/.exec(row?.details)?.[1]);
      if (!line) return;
      const lines = area.value.split("\n");
      const start = lines.slice(0, line - 1).join("\n").length + (line > 1);
      select(start, start + lines[line - 1].length);
    });
  }

  async function show(file) {
    const name = file.name.replace(/(?<=.)\.[^.]*$/, "");
    $("#sf-picture-h").textContent = file.name;
    try {
      const { bitmap, image } = await pixelsOf(file);
      const reading = readPicture(image);
      if (reading.problem) showProblem(reading.problem);
      else showReading(reading, bitmap, name);
    } catch {
      showProblem("The browser cannot open this file as a picture.");
    }
    if (!dialog.isConnected) return;
    const closed = new Promise((resolve) => dialog.addEventListener("close", resolve, { once: true }));
    dialog.showModal();
    qs(dialog, ".drawer-body").scrollTop = 0;
    await closed;
  }

  let last = Promise.resolve();
  return (file) => (last = last.then(() => show(file))); // one after the other
}
