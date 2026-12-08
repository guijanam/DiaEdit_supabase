"use client";

import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Pencil } from "lucide-react";
import { ArrayFieldEditor } from "@/components/dashboard/array-field-editor";
import { TurnOrderEditor } from "@/components/dashboard/turn-order-editor";
import {
  isTurnField,
  turnValueColor,
  type CellEditField,
} from "@/lib/turn-order";
import type { OfficeArrayField } from "@/types";

// 교번순서(근무표 계산에 쓰임)와 교번선택은 한 칸씩 즉시 저장하는 칸 편집기로,
// 나머지 목록은 일괄 편집기로 수정한다.
const isCellEditField = (f: OfficeArrayField): f is CellEditField =>
  isTurnField(f) || f === "dia_selects";

const FIELD_CONFIG: {
  field: OfficeArrayField;
  label: string;
  color: string;
  badgeColor: string;
}[] = [
  {
    field: "dia_turns1",
    label: "기관사",
    color: "bg-blue-50 border-blue-200 dark:bg-blue-950 dark:border-blue-800",
    badgeColor: "text-blue-600 dark:text-blue-400",
  },
  {
    field: "dia_turns2",
    label: "차장",
    color: "bg-green-50 border-green-200 dark:bg-green-950 dark:border-green-800",
    badgeColor: "text-green-600 dark:text-green-400",
  },
  {
    field: "dia_turns3",
    label: "운휴",
    color: "bg-purple-50 border-purple-200 dark:bg-purple-950 dark:border-purple-800",
    badgeColor: "text-purple-600 dark:text-purple-400",
  },
  {
    field: "sub_turns",
    label: "4조2교대(예비)",
    color: "bg-orange-50 border-orange-200 dark:bg-orange-950 dark:border-orange-800",
    badgeColor: "text-orange-600 dark:text-orange-400",
  },
  {
    field: "dia_selects",
    label: "교번선택",
    color: "bg-indigo-50 border-indigo-200 dark:bg-indigo-950 dark:border-indigo-800",
    badgeColor: "text-indigo-600 dark:text-indigo-400",
  },
];

export function OfficeInfoTab() {
  const { officeInfo } = useAuth();
  const [editingField, setEditingField] = useState<OfficeArrayField | null>(
    null
  );

  if (!officeInfo) return null;

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
        토요일이 휴일에 해당하는 승무소는 토요일 관련 테이블을 수정 할 필요가 없습니다.
      </div>

      {FIELD_CONFIG.map(({ field, label, color, badgeColor }) => (
        <div key={field} className="flex items-start justify-between gap-4 rounded-lg border p-4">
          <div className="flex-1">
            <p className="mb-2 text-sm text-muted-foreground">{label}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
              {officeInfo[field]?.length > 0 ? (
                officeInfo[field].map((item, index) => (
                  <div
                    key={index}
                    className={`rounded-lg border px-3 py-2 text-sm font-medium ${
                      (isCellEditField(field) && turnValueColor(item)) || color
                    }`}
                  >
                    <span className={`font-semibold ${badgeColor}`}>
                      {index + 1}.
                    </span>{" "}
                    {item}
                  </div>
                ))
              ) : (
                <span className="text-sm text-muted-foreground">-</span>
              )}
            </div>
          </div>
          <Button
            size="sm"
            onClick={() => setEditingField(field)}
            className="flex-shrink-0"
          >
            <Pencil className="mr-1 h-3 w-3" />
            수정
          </Button>
        </div>
      ))}

      {editingField && isCellEditField(editingField) && (
        <TurnOrderEditor
          field={editingField}
          open
          onClose={() => setEditingField(null)}
        />
      )}
      {editingField && !isCellEditField(editingField) && (
        <ArrayFieldEditor
          field={editingField}
          open={!!editingField}
          onClose={() => setEditingField(null)}
        />
      )}
    </div>
  );
}
