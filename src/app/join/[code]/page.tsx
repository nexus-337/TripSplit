import { JoinTripView } from "@/frontend/components/JoinTripView";

export default async function JoinCodePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <JoinTripView inviteCode={code} />;
}
