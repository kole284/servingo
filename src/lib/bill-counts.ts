/**
 * Whether a bill is still charged: everything except a rejected bill, unless another restaurant
 * took it over at the same price. A rejected bill not yet settled is left out until Servingo decides.
 */
export const billCounts = (bill: { status: string; resolution: string | null }) =>
  bill.status !== "rejected" || bill.resolution === "other_restaurant";
