import { spendingColor } from "@/lib/spending-presentation";
import {
  Archive,
  ArrowLeftRight,
  BadgeDollarSign,
  Banknote,
  BriefcaseBusiness,
  Bus,
  Car,
  ChartCandlestick,
  ChartLine,
  CircleHelp,
  ClipboardList,
  Coffee,
  CreditCard,
  Download,
  Fuel,
  Gift,
  GraduationCap,
  Handshake,
  HeartPulse,
  House,
  Hotel,
  Landmark,
  Luggage,
  Music,
  Plane,
  Receipt,
  Repeat,
  RotateCcw,
  Settings,
  ShoppingBag,
  ShoppingBasket,
  Smartphone,
  SquareDashed,
  Ticket,
  TrainFront,
  Users,
  Utensils,
  Wallet,
  WalletCards,
  Wrench,
  Zap,
} from "lucide-react";

// Presentation only. These symbols never categorize or change a financial record.
export const icons = {
  archive: Archive,
  transfer: ArrowLeftRight,
  credit: BadgeDollarSign,
  income: Banknote,
  work: BriefcaseBusiness,
  bus: Bus,
  car: Car,
  holding: ChartCandlestick,
  investment: ChartLine,
  unknown: CircleHelp,
  inquiry: ClipboardList,
  coffee: Coffee,
  card: CreditCard,
  export: Download,
  fuel: Fuel,
  gift: Gift,
  education: GraduationCap,
  deal: Handshake,
  health: HeartPulse,
  home: House,
  hotel: Hotel,
  account: Landmark,
  trip: Luggage,
  music: Music,
  flight: Plane,
  transaction: Receipt,
  subscription: Repeat,
  refund: RotateCcw,
  settings: Settings,
  shopping: ShoppingBag,
  groceries: ShoppingBasket,
  phone: Smartphone,
  entertainment: Ticket,
  train: TrainFront,
  people: Users,
  restaurant: Utensils,
  wallet: Wallet,
  bankPoints: WalletCards,
  service: Wrench,
  utilities: Zap,
  uncategorized: SquareDashed,
} as const;
export type IconName = keyof typeof icons;
const routes: Record<string, IconName> = {
  "/": "transaction",
  "/accounts": "account",
  "/payments": "wallet",
  "/cards": "card",
  "/credits": "credit",
  "/wallet": "wallet",
  "/trips": "trip",
  "/subscriptions": "subscription",
  "/benefits": "refund",
  "/people": "people",
  "/inquiries": "inquiry",
  "/archive": "archive",
  "/investments": "holding",
  "/net-worth": "investment",
};
export const navigationIcon = (href: string): IconName => routes[href] ?? "unknown";
// Specific categories precede their parent. Merchants are a fallback only when the category has no known symbol.
const rules: [RegExp, IconName][] = [
  [/uber\s*eats|doordash|grubhub|restaurant|takeout/, "restaurant"],
  [/hotel|lodging|accommodation/, "hotel"],
  [/coffee|cafe|café/, "coffee"],
  [/grocer|supermarket/, "groceries"],
  [/airfare|airline|flight/, "flight"],
  [/train|rail/, "train"],
  [/bus|transit/, "bus"],
  [/gas|fuel|petrol/, "fuel"],
  [/uber|lyft|taxi|parking|vehicle|\bcar\b|transport/, "car"],
  [/music|spotify/, "music"],
  [/entertainment|cinema|movie|recreation/, "entertainment"],
  [/education|tuition|school|books/, "education"],
  [/health|medical|pharmacy|fitness/, "health"],
  [/utility|utilities|electric|water|internet/, "utilities"],
  [/phone|mobile/, "phone"],
  [/rent|mortgage|home|household/, "home"],
  [/gift|donation|charity/, "gift"],
  [/income|paycheck|payroll|salary/, "income"],
  [/transfer/, "transfer"],
  [/refund|reimbursement/, "refund"],
  [/subscription/, "subscription"],
  [/food|meal|dining/, "restaurant"],
  [/shopping|purchase|clothing|amazon|retail/, "shopping"],
  [/travel/, "trip"],
  [/investment|brokerage|stock/, "investment"],
  [/bank|checking|saving/, "account"],
  [/payment|wallet/, "wallet"],
  [/export/, "export"],
  [/setting/, "settings"],
  [/repair|maintenance|service/, "service"],
];
export function iconForName(name: string): IconName {
  const normalized = name.toLocaleLowerCase("en-US");
  return rules.find(([pattern]) => pattern.test(normalized))?.[1] ?? "unknown";
}
const uncategorized = (category?: string | null) => !category || category === "Uncategorized";
export function transactionIcon({
  category,
  merchant,
  spendingType,
  refundOf,
}: {
  category?: string | null;
  merchant: string;
  spendingType?: string | null;
  refundOf?: string | null;
}): IconName {
  if (spendingType === "transfer") return "transfer";
  if (refundOf) return uncategorized(category) ? "refund" : iconForName(category!);
  if (spendingType === "income") return "income";
  const categoryIcon = uncategorized(category) ? "unknown" : iconForName(category!);
  if (categoryIcon !== "unknown") return categoryIcon;
  const merchantIcon = iconForName(merchant);
  return merchantIcon === "unknown" && uncategorized(category) ? "uncategorized" : merchantIcon;
}

// Colors live in app/tokens.css; a category's tint matches its Spending bar.
export function transactionTint(kind: IconName, category?: string | null) {
  if (kind === "income") return "var(--tint-income)";
  if (kind === "transfer") return "var(--tint-transfer)";
  if (kind === "refund") return "var(--tint-refund)";
  if (uncategorized(category)) return "var(--ui-gray)";
  return spendingColor(category!);
}
