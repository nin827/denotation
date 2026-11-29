import { h } from "./dom.js";
import { openModal } from "./modal.js";

const cap = (s) => s[0].toUpperCase() + s.slice(1);
export function scalarInput(type, value, onInput, eventName = "input") {
  const on = `on${cap(eventName)}`;
  switch (type) {
    case "checkbox":
      return h("input", { type: "checkbox", checked: !!value, onChange: (e) => onInput(e.target.checked) });
    case "number":
      return h("input", { type: "number", step: "any", value: value ?? "", [on]: (e) => onInput(e.target.value) });
    case "date":
      return h("input", { type: "date", value: value ?? "", [on]: (e) => onInput(e.target.value) });
    default:
      return h("input", { type: "text", value: value ?? "", [on]: (e) => onInput(e.target.value) });
  }
}

const CUSTOM = "\u0000custom";
/**
 * A dropdown of `options` plus a current value that is not one of them, with "(Custom)" always last: choosing it asks for a
 * value in a small dialog. `onChange(value)` gets the option / custom text, or "" for the empty entry.
 */
export function customSelect({ value, options, ariaLabel, onChange, max = 80 }) {
  const current = value ?? "";
  const sel = h("select", { "aria-label": ariaLabel, onChange: (e) => {
    if (e.target.value !== CUSTOM) return onChange(e.target.value);
    sel.value = current;
    askCustom(current && !options.includes(current) ? current : "", (v) => {
      // the dropdown keeps showing it: add it as an entry just above "(Custom)"
      if (![...sel.options].some((o) => o.value === v)) sel.insertBefore(h("option", { value: v }, v), sel.lastElementChild);
      sel.value = v;
      onChange(v);
    });
  } },
  h("option", { value: "" }, ""),
  options.map((o) => h("option", { value: o }, o)),
  current && !options.includes(current) ? h("option", { value: current }, current) : null,
  h("option", { value: CUSTOM }, "(Custom)"));
  sel.value = current;
  function askCustom(start, done) {
    const input = h("input", { type: "text", value: start, maxlength: max, placeholder: "Your own value", "aria-label": "Custom value", style: "font-size:16px", autocomplete: "off" });
    openModal({
      title: "Custom value",
      content: h("label", {}, "Value", input),
      actions: [{ label: "Cancel" }, { label: "Use it", class: "primary", run: () => {
        const v = input.value.trim();
        if (!v) throw new Error("Type a value, or cancel.");
        done(v);
      } }]
    });
    setTimeout(() => input.focus(), 0);
  }
  return sel;
}
