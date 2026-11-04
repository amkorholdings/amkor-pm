import { ProspectList } from "@/components/prospect-list";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  return <ProspectList kind="prospect" sp={await searchParams} />;
}
