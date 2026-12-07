import { portfolioSchema, type Asset, type Portfolio } from "../types";

function validateSaleTarget(asset: Asset, date: string) {
  if (date < asset.acquired) throw new Error(`That's before the asset was acquired (${asset.acquired}).`);
  if (asset.kind === "building" && asset.parts.some(part => part.date >= date && !(part.date === asset.acquired && date === asset.acquired))) throw new Error("There are improvements dated on or after this month — adjust them first.");
  if (asset.events.some(event => event.date >= date)) throw new Error(asset.kind === "land" ? "There are appraisals dated on or after this month — adjust them first." : "There are impairments, revaluations, or repairs dated on or after this month — adjust them first.");
}

export function saveSale(portfolio: Portfolio, asset: Asset, sale: NonNullable<Asset["sale"]>, allocations: Record<string, number>): Portfolio {
  const lock = portfolio.policies.lockThrough;
  if (lock && (sale.date <= lock || (asset.sale && asset.sale.date <= lock))) throw new Error(`Books are locked through ${lock}.`);
  validateSaleTarget(asset, sale.date);
  if (asset.kind === "land") for (const building of portfolio.assets.filter(candidate => candidate.kind === "building" && candidate.landId === asset.id && !candidate.sale && candidate.acquired <= sale.date && Object.hasOwn(allocations, candidate.id))) validateSaleTarget(building, sale.date);
  return portfolioSchema.parse({
    ...portfolio,
    assets: portfolio.assets.map(a => {
      if (a.id === asset.id) return { ...a, sale };
      if (asset.kind !== "land" || a.kind !== "building" || a.landId !== asset.id || a.sale || a.acquired > sale.date || !Object.hasOwn(allocations, a.id)) return a;
      return { ...a, sale: { date: sale.date, price: allocations[a.id], note: `Sold with ${asset.name}` } };
    }),
  });
}
