import { PlannerApp } from "../components/PlannerApp";

export const dynamic = "force-dynamic";

export default function HomePage(): React.JSX.Element {
  const today = new Date().toISOString().slice(0, 10);
  return <PlannerApp defaultToday={today} />;
}
