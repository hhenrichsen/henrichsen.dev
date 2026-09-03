import { formatCount, formatCustomary, formatGrams, type Dimension } from "./units";

// Recipe enhancement: the unit toggle, serving scaling, and check
// persistence. Everything here is optional — the shipped page is already the
// table and the method in customary with the metric value under each
// quantity, and the checkboxes already tick. Loaded on pages that carry a
// recipe, never elsewhere.

const UNITS_KEY = "recipe-units";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage disabled — the choice lives for this page only.
  }
}

function checkKey(recipe: HTMLElement): string {
  return `recipe-check:${recipe.dataset.recipe ?? ""}`;
}

function setPressed(recipe: HTMLElement, attribute: string, value: string): void {
  recipe.querySelectorAll<HTMLElement>(`[${attribute}]`).forEach((button) => {
    button.setAttribute("aria-pressed", String(button.getAttribute(attribute) === value));
  });
}

function applyUnits(recipe: HTMLElement, value: string): void {
  recipe.dataset.recipeUnits = value;
  setPressed(recipe, "data-recipe-units-set", value);
}

function scaleQuantities(recipe: HTMLElement, factor: number): void {
  recipe.querySelectorAll<HTMLElement>("[data-qty]").forEach((node) => {
    const customary = node.querySelector<HTMLElement>("[data-qty-customary]");
    const metric = node.querySelector<HTMLElement>("[data-qty-metric]");
    const grams = Number(node.dataset.grams);
    const weight = Number.isFinite(grams) ? formatGrams(grams * factor) : undefined;

    if (node.dataset.qtyKind === "count") {
      const count = Number(node.dataset.count) * factor;
      if (!Number.isFinite(count)) return;
      const counted = formatCount(count, node.dataset.unit ?? "", node.dataset.unitPlural);
      if (customary) customary.textContent = weight ? `${counted} (${weight})` : counted;
      if (metric) metric.textContent = weight ?? counted;
      return;
    }

    if (weight === undefined) return;
    const milliliters = Number(node.dataset.ml);
    const kind = (node.dataset.qtyKind as Dimension) ?? "mass";
    const volumetric = kind === "volume" && Number.isFinite(milliliters);
    if (customary) {
      customary.textContent = formatCustomary(
        (volumetric ? milliliters : grams) * factor,
        volumetric ? "volume" : "mass",
      );
    }
    if (metric) metric.textContent = weight;
  });
}

function restoreChecks(recipe: HTMLElement): void {
  const stored = read(checkKey(recipe));
  if (!stored) return;
  let checked: unknown;
  try {
    checked = JSON.parse(stored);
  } catch {
    return;
  }
  if (!Array.isArray(checked)) return;
  const wanted = new Set(checked.filter((id): id is string => typeof id === "string"));
  recipe.querySelectorAll<HTMLInputElement>("[data-recipe-check]").forEach((box) => {
    box.checked = wanted.has(box.dataset.recipeCheck ?? "");
  });
}

function persistChecks(recipe: HTMLElement): void {
  const checked = new Set<string>();
  recipe.querySelectorAll<HTMLInputElement>("[data-recipe-check]").forEach((box) => {
    if (box.checked) checked.add(box.dataset.recipeCheck ?? "");
  });
  write(checkKey(recipe), JSON.stringify([...checked]));
}

function initRecipe(recipe: HTMLElement): void {
  if (recipe.dataset.recipeReady === "true") return;
  recipe.dataset.recipeReady = "true";

  const units = read(UNITS_KEY);
  if (units === "customary" || units === "metric") applyUnits(recipe, units);

  restoreChecks(recipe);

  recipe.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const unitButton = event.target.closest<HTMLElement>("[data-recipe-units-set]");
    if (unitButton) {
      const value = unitButton.dataset.recipeUnitsSet!;
      applyUnits(recipe, value);
      write(UNITS_KEY, value);
    }
  });

  recipe.addEventListener("change", (event) => {
    if (event.target instanceof HTMLInputElement && event.target.dataset.recipeCheck) {
      persistChecks(recipe);
    }
  });

  const basis = Number(recipe.dataset.recipeServes);
  const scale = recipe.querySelector<HTMLInputElement>("[data-recipe-scale]");
  if (scale && Number.isFinite(basis) && basis > 0) {
    scale.addEventListener("input", () => {
      const serves = Number(scale.value);
      if (!Number.isFinite(serves) || serves <= 0) return;
      scaleQuantities(recipe, serves / basis);
    });
  }
}

export function initRecipes(): void {
  document.querySelectorAll<HTMLElement>("[data-recipe]").forEach(initRecipe);
}
