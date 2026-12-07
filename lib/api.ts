import { getSupabase } from "@/lib/supabase";
import { parsePostgresArray, toPostgresArray } from "@/lib/utils";
import type { Office, Dia, OfficeArrayField } from "@/types";
import type { TurnAnchor } from "@/lib/turn-order";

export async function fetchOfficeList(): Promise<string[]> {
  const { data, error } = await getSupabase()
    .from("office")
    .select("office_name")
    .order("office_name");

  if (error) throw error;
  return (data || []).map((o) => o.office_name);
}

export async function fetchOfficeInfo(
  officeName: string
): Promise<Office | null> {
  const { data, error } = await getSupabase()
    .from("office")
    .select("*")
    .eq("office_name", officeName)
    .single();

  if (error) throw error;
  if (!data) return null;

  return {
    ...data,
    dia_turns1: parsePostgresArray(data.dia_turns1),
    dia_turns2: parsePostgresArray(data.dia_turns2),
    dia_turns3: parsePostgresArray(data.dia_turns3),
    sub_turns: parsePostgresArray(data.sub_turns),
    dia_selects: parsePostgresArray(data.dia_selects),
  } as Office;
}

export async function updateOfficeField(
  officeName: string,
  field: OfficeArrayField,
  values: string[]
) {
  const { error } = await getSupabase()
    .from("office")
    .update({ [field]: toPostgresArray(values) })
    .eq("office_name", officeName);

  if (error) throw error;
}

// 교번순서 한 칸을 고치기 직전, 서버의 최신 배열을 다시 읽는다(동시 수정 감지용).
export async function fetchOfficeField(
  officeName: string,
  field: OfficeArrayField
): Promise<string[]> {
  const { data, error } = await getSupabase()
    .from("office")
    .select(field)
    .eq("office_name", officeName)
    .single();
  if (error) throw error;
  return parsePostgresArray((data as Record<string, unknown>)[field]);
}

// 이 교번순서(dia_turns_slot)를 쓰는 직원과 각자의 기준 근무번호.
export async function fetchTurnAnchors(
  officeName: string,
  slot: 1 | 2
): Promise<TurnAnchor[]> {
  const { data, error } = await getSupabase()
    .from("coworker_list")
    .select("staff_id, staff_name, reference_shift")
    .eq("office_name", officeName)
    .eq("dia_turns_slot", slot);
  if (error) throw error;
  return (data || []) as TurnAnchor[];
}

export async function touchOfficeDiaUpdatedAt(officeName: string) {
  const { error } = await getSupabase()
    .from("office")
    .update({ dia_updated_at: new Date().toISOString() })
    .eq("office_name", officeName);
  if (error) throw error;
}

export async function fetchDias(officeName: string): Promise<Dia[]> {
  const { data, error } = await getSupabase()
    .from("dia")
    .select("*")
    .eq("office_name", officeName)
    .order("id");

  if (error) throw error;
  return (data || []) as Dia[];
}

export async function createDia(dia: Omit<Dia, "id">) {
  // 현재 최대 id 조회하여 시퀀스 충돌 방지
  const { data: maxData } = await getSupabase()
    .from("dia")
    .select("id")
    .order("id", { ascending: false })
    .limit(1)
    .single();

  const nextId = (maxData?.id ?? 0) + 1;

  const { error } = await getSupabase()
    .from("dia")
    .insert({ ...dia, id: nextId });
  if (error) throw error;

  await touchOfficeDiaUpdatedAt(dia.office_name);
}

export async function updateDia(id: number, dia: Partial<Dia>) {
  const {
    id: _,
    office_name: _on,
    office_id: _oi,
    ...updateData
  } = dia as Dia;
  const { error } = await getSupabase()
    .from("dia")
    .update(updateData)
    .eq("id", id);
  if (error) throw error;

  if (dia.office_name) {
    await touchOfficeDiaUpdatedAt(dia.office_name);
  }
}

export async function deleteDia(id: number, officeName: string) {
  const { error } = await getSupabase().from("dia").delete().eq("id", id);
  if (error) throw error;

  await touchOfficeDiaUpdatedAt(officeName);
}

export async function authenticate(
  officeName: string,
  password: string
): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

  const res = await fetch(`${url}/functions/v1/authenticate`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
      apikey: key,
    },
    body: JSON.stringify({ office_name: officeName, password }),
  });

  const data = await res.json();
  return data?.success === true;
}
