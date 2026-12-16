import { portfolioSchema, type Asset, type Portfolio } from "../types";
import { formatMonth } from "./dates";

function validateSaleTarget(asset: Asset, date: string) {
  if (date < asset.acquired) throw new Error(`${asset.kind === "building" ? "Sale month" : "Sale month"} is before the ${asset.kind === "building" ? "building's in-service" : "land acquisition"} month (${asset.acquired}).`);
  const conflicts = [
    ...(asset.kind === "building" ? asset.parts.filter(part => part.date >= date && !(part.date === asset.acquired && date === asset.acquired) && !asset.events.some(event => event.improvementId === part.id)).map(part => `Improvement '${part.name}' (${formatMonth(part.date)})`) : []),
    ...asset.events.filter(event => event.date >= date).map(event => `${event.kind === "repair" ? "Repair" : event.kind[0].toUpperCase() + event.kind.slice(1)} '${event.note || event.id}' (${formatMonth(event.date)})`),
  ];
  if (conflicts.length) throw new Error(`${conflicts.join("; ")} ${conflicts.length === 1 ? "is" : "are"} in or after the sale month.`);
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
