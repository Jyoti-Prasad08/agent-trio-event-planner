import { PlannerApp } from "../components/PlannerApp";
import { getTodayIstIso } from "../lib/server/clock";

export const dynamic = "force-dynamic";

export default function HomePage(): React.JSX.Element {
  const today = getTodayIstIso();
  return <PlannerApp defaultToday={today} />;
}
