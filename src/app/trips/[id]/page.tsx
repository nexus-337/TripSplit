import { TripWorkspaceShell } from "@/frontend/components/workspace/TripWorkspaceShell";

export default async function TripPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <TripWorkspaceShell tripId={id} />;
}
