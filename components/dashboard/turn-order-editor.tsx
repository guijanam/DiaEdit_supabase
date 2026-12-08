"use client";

import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import * as api from "@/lib/api";
import {
  type ElementOp,
  type TurnAnchor,
  type TurnField,
  type CellEditField,
  TURN_SLOT,
  isTurnField,
  applyElementOp,
  isDestructiveOp,
  describeOp,
  validateElementValue,
  shiftFormatWarning,
  findBrokenAnchors,
  turnValueColor,
} from "@/lib/turn-order";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Loader2,
  ChevronUp,
  ChevronDown,
  Pencil,
  Trash2,
  Plus,
  Copy,
} from "lucide-react";

// 교번순서(기관사=dia_turns1, 차장=dia_turns2)와 교번선택(dia_selects) 편집 창.
// 교번선택은 순서가 근무표를 만들지 않으므로 직원 앵커·근무표 경고를 생략한다.
// guijanam-dia_supervisor 의 교번 관리와 같은 방식으로, 한 칸 연산마다 즉시
// 저장한다. 저장 직전 서버 배열을 다시 읽어 화면을 띄운 시점과 다르면
// (supervisor 나 다른 관리자가 먼저 수정) 덮어쓰지 않는다.

const FIELD_LABELS: Record<CellEditField, string> = {
  dia_turns1: "기관사",
  dia_turns2: "차장",
  dia_selects: "교번선택",
};

const FIELD_COLORS: Record<CellEditField, string> = {
  dia_turns1:
    "bg-blue-50 border-blue-200 dark:bg-blue-950 dark:border-blue-800",
  dia_turns2:
    "bg-green-50 border-green-200 dark:bg-green-950 dark:border-green-800",
  dia_selects:
    "bg-indigo-50 border-indigo-200 dark:bg-indigo-950 dark:border-indigo-800",
};

// 기관사↔차장 교번순서는 서로 같거나 거의 같은 경우가 많아 불러오기를 허용.
// 교번선택은 보통 기관사 교번순서의 근무번호로 채운다.
const COPY_SOURCE: Record<CellEditField, TurnField> = {
  dia_turns1: "dia_turns2",
  dia_turns2: "dia_turns1",
  dia_selects: "dia_turns1",
};

const MAX_NAMES = 10;

// 앵커 소실 경고 문구: 이름 10명까지 + 외 N명
function formatNames(names: string[]): string {
  if (names.length <= MAX_NAMES) return names.join(", ");
  return `${names.slice(0, MAX_NAMES).join(", ")} 외 ${names.length - MAX_NAMES}명`;
}

interface TurnOrderEditorProps {
  field: CellEditField;
  open: boolean;
  onClose: () => void;
}

export function TurnOrderEditor({ field, open, onClose }: TurnOrderEditorProps) {
  const { officeInfo, officeName, reloadData } = useAuth();
  const label = FIELD_LABELS[field];
  const sourceField = COPY_SOURCE[field];
  const isTurn = isTurnField(field);
  const listName = isTurn ? "교번순서" : "교번선택";

  const [arr, setArr] = useState<string[]>(() => [...(officeInfo?.[field] || [])]);
  // 낙관적 동시성 기준: 화면에 띄운 시점의 서버 배열
  const [snapshot, setSnapshot] = useState<string[]>(() => [
    ...(officeInfo?.[field] || []),
  ]);
  const [anchors, setAnchors] = useState<TurnAnchor[]>([]);
  const [anchorsLoading, setAnchorsLoading] = useState(isTurn);

  const [pendingOp, setPendingOp] = useState<ElementOp | null>(null);
  const [draftOp, setDraftOp] = useState<ElementOp | null>(null);
  const [elementDraft, setElementDraft] = useState("");

  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // 열 때 서버 최신값과 이 교번을 쓰는 직원 앵커를 받아온다
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [fresh, anchorRows] = await Promise.all([
          api.fetchOfficeField(officeName, field),
          isTurnField(field)
            ? api.fetchTurnAnchors(officeName, TURN_SLOT[field])
            : Promise.resolve([]),
        ]);
        if (!active) return;
        setArr(fresh);
        setSnapshot(fresh);
        setAnchors(anchorRows);
      } catch (e) {
        if (active)
          setError(e instanceof Error ? e.message : "목록 로딩 실패");
      } finally {
        if (active) setAnchorsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [officeName, field]);

  // 편집 전에 이미 깨져 있는 앵커(기존 파손도 노출할 가치가 있다)
  const preBroken = useMemo(
    () => (anchorsLoading ? [] : findBrokenAnchors(arr, anchors)),
    [arr, anchors, anchorsLoading]
  );

  // 확인 대기 중인 연산의 결과 미리보기
  const preview = useMemo(() => {
    if (!pendingOp) return null;
    const nextArr = applyElementOp(arr, pendingOp);
    return { nextArr, broken: findBrokenAnchors(nextArr, anchors) };
  }, [pendingOp, arr, anchors]);

  // ---- 연산 실행 (쓰기 직전 재조회 + 스냅샷 비교) ----
  const doApplyOp = async (op: ElementOp) => {
    setBusy(true);
    setError(null);
    try {
      const freshArr = await api.fetchOfficeField(officeName, field);
      // 다른 곳에서 먼저 수정했으면 덮어쓰지 않는다
      if (freshArr.join("\u0000") !== snapshot.join("\u0000")) {
        setArr(freshArr);
        setSnapshot(freshArr);
        setPendingOp(null);
        setChanged(true);
        setError(
          `다른 곳에서 이 ${listName}을 먼저 수정했습니다. 최신 순서로 새로 불러왔으니 다시 시도하세요.`
        );
        return;
      }

      // 화면 사본이 아니라 서버에서 방금 읽은 배열에 연산을 적용해 쓴다
      const nextArr = applyElementOp(freshArr, op);
      await api.updateOfficeField(officeName, field, nextArr);

      setArr(nextArr);
      setSnapshot(nextArr);
      setPendingOp(null);
      setChanged(true);
      const shiftNote = isTurn && isDestructiveOp(op)
        ? " 이후 근무표가 바뀝니다."
        : "";
      setDone(`${describeOp(op, freshArr)}${shiftNote}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "저장 실패");
    } finally {
      setBusy(false);
    }
  };

  // 연산 요청 → 파괴적이거나 앵커가 깨지면 확인 창, 아니면 즉시 저장
  const requestOp = (op: ElementOp) => {
    setError(null);
    setDone(null);
    // 교번선택은 근무표와 무관: 삭제·전체 교체만 확인하고 나머지는 바로 저장
    if (!isTurn) {
      if (op.kind === "delete" || op.kind === "replace") setPendingOp(op);
      else void doApplyOp(op);
      return;
    }
    const broken = findBrokenAnchors(applyElementOp(arr, op), anchors);
    // 앵커 소실 없는 순수 rename 은 확인 없이 저장한다.
    // 130칸 순환의 한 칸 변경까지 확인 창으로 막으면 경고를 무시하는 습관이 생긴다.
    if (!isDestructiveOp(op) && broken.length === 0) {
      void doApplyOp(op);
      return;
    }
    setPendingOp(op);
  };

  // rename/insert 는 값 입력 창을 먼저 띄운다
  const openDraft = (op: ElementOp) => {
    setError(null);
    setDone(null);
    setDraftOp(op);
    setElementDraft(op.kind === "rename" ? (arr[op.index] ?? "") : "");
  };

  const draftError = validateElementValue(elementDraft);
  const draftWarning = draftError ? null : shiftFormatWarning(elementDraft);

  const confirmDraft = () => {
    if (!draftOp || draftError) return;
    if (draftOp.kind !== "rename" && draftOp.kind !== "insert") return;
    const value = elementDraft.trim();
    const op: ElementOp = { kind: draftOp.kind, index: draftOp.index, value };
    setDraftOp(null);
    requestOp(op);
  };

  const requestCopy = () => {
    requestOp({
      kind: "replace",
      values: [...(officeInfo?.[sourceField] || [])],
      label: FIELD_LABELS[sourceField],
    });
  };

  const copyOrder = async () => {
    try {
      await navigator.clipboard.writeText(arr.join(", "));
      setDone("현재 순서를 클립보드에 복사했습니다.");
    } catch {
      setError("클립보드 복사에 실패했습니다.");
    }
  };

  // 닫을 때 저장한 게 있으면 대시보드 데이터를 새로 받는다
  const handleClose = async () => {
    if (busy) return;
    if (changed) await reloadData();
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={() => {}}>
      <DialogContent
        className="max-h-[90vh] overflow-hidden flex flex-col sm:max-w-3xl"
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>{isTurn ? `${label} 교번순서 수정` : "교번선택 수정"}</DialogTitle>
          <DialogDescription>
            {isTurn
              ? "순서 자체가 근무표를 만듭니다. 칸을 삽입·삭제·이동하면 이 교번을 쓰는 직원 전원의 근무표가 이후로 한 칸씩 밀립니다. 조작마다 바로 저장되고 되돌리기가 없으니, 위험한 편집 전에는 \"현재 순서 복사\"로 백업하세요."
              : "앱에서 기준 근무를 고를 때 보이는 선택지 목록입니다. 조작마다 바로 저장되고 되돌리기가 없으니, 큰 편집 전에는 \"현재 순서 복사\"로 백업하세요."}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {arr.length}칸
            {isTurn &&
              (anchorsLoading ? " · 직원 확인 중..." : ` · 직원 ${anchors.length}명 사용중`)}
          </p>
          <div className="flex flex-wrap items-center gap-1">
            <Button variant="outline" size="sm" onClick={copyOrder}>
              <Copy className="h-3.5 w-3.5" />
              현재 순서 복사
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || anchorsLoading}
              onClick={requestCopy}
            >
              {FIELD_LABELS[sourceField]} 교번 불러오기
            </Button>
          </div>
        </div>

        {done && (
          <p className="text-sm font-medium text-green-600 dark:text-green-400">
            {done}
          </p>
        )}
        {error && <p className="text-destructive text-sm font-medium">{error}</p>}

        {preBroken.length > 0 && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-xs">
            <p className="font-semibold text-destructive">
              기준 근무번호가 이 교번순서에 없는 직원이 있습니다 (근무표 계산 불가)
            </p>
            {preBroken.map((b) => (
              <p key={b.shift} className="text-destructive">
                {b.shift}: {formatNames(b.names)}
              </p>
            ))}
          </div>
        )}

        <div className="flex-1 space-y-2 overflow-y-auto pr-1">
          <Button
            variant="outline"
            size="xs"
            disabled={busy || anchorsLoading}
            onClick={() => openDraft({ kind: "insert", index: 0, value: "" })}
          >
            맨 앞에 삽입
          </Button>

          {arr.length === 0 ? (
            <p className="text-muted-foreground text-sm text-center py-6">
              {listName}이 비어 있습니다. &quot;맨 앞에 삽입&quot;으로 첫 칸을
              추가하세요.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-5">
              {arr.map((v, i) => (
                <div
                  key={`${i}-${v}`}
                  className={`rounded-md border p-1.5 flex flex-col gap-1 ${turnValueColor(v) ?? FIELD_COLORS[field]}`}
                >
                  <span className="text-xs text-muted-foreground">{i + 1}.</span>
                  <span className="font-mono text-sm truncate" title={v}>
                    {v}
                  </span>
                  <div className="flex items-center gap-0.5">
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      title="한 칸 앞으로"
                      disabled={i === 0 || busy || anchorsLoading}
                      onClick={() => requestOp({ kind: "move", index: i, delta: -1 })}
                    >
                      <ChevronUp />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      title="한 칸 뒤로"
                      disabled={i === arr.length - 1 || busy || anchorsLoading}
                      onClick={() => requestOp({ kind: "move", index: i, delta: 1 })}
                    >
                      <ChevronDown />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      title="근무번호 수정"
                      disabled={busy || anchorsLoading}
                      onClick={() => openDraft({ kind: "rename", index: i, value: v })}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      title="이 칸 뒤에 삽입"
                      disabled={busy || anchorsLoading}
                      onClick={() => openDraft({ kind: "insert", index: i + 1, value: "" })}
                    >
                      <Plus />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      title="삭제"
                      disabled={busy || anchorsLoading}
                      onClick={() => requestOp({ kind: "delete", index: i })}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <DialogFooter className="border-t pt-4">
          <Button onClick={handleClose} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "닫기"}
          </Button>
        </DialogFooter>
      </DialogContent>

      {/* 값 입력 창 (rename / insert) */}
      <Dialog
        open={draftOp !== null}
        onOpenChange={(o) => {
          if (!o && !busy) setDraftOp(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {draftOp?.kind === "rename" ? "근무번호 수정" : "근무번호 삽입"}
            </DialogTitle>
            <DialogDescription>
              {!isTurn
                ? draftOp?.kind === "rename"
                  ? `${draftOp.index + 1}번 칸의 근무번호를 바꿉니다.`
                  : draftOp?.kind === "insert"
                    ? draftOp.index === 0
                      ? "맨 앞에 새 칸을 넣습니다."
                      : `${draftOp.index}번 칸 뒤에 새 칸을 넣습니다.`
                    : null
                : draftOp?.kind === "rename"
                ? `${draftOp.index + 1}번 칸의 근무번호를 바꿉니다. 순환 중 이 한 칸만 바뀝니다.`
                : draftOp?.kind === "insert"
                  ? draftOp.index === 0
                    ? "맨 앞에 새 칸을 넣습니다. 이후 근무표가 한 칸씩 밀립니다."
                    : `${draftOp.index}번 칸 뒤에 새 칸을 넣습니다. 이후 근무표가 한 칸씩 밀립니다.`
                  : null}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            <Input
              type="text"
              autoFocus
              value={elementDraft}
              placeholder="예) 56, 52~, 휴22, 대11~"
              onChange={(e) => setElementDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !draftError) confirmDraft();
              }}
              className="h-9 font-mono"
            />
            {draftError && elementDraft.length > 0 && (
              <p className="text-destructive text-xs font-medium">{draftError}</p>
            )}
            {draftWarning && (
              <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                {draftWarning}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <Button variant="outline" onClick={() => setDraftOp(null)}>
                취소
              </Button>
              <Button onClick={confirmDraft} disabled={draftError !== null}>
                확인
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 근무표를 바꾸는 연산 확인 창 */}
      <Dialog
        open={pendingOp !== null}
        onOpenChange={(o) => {
          if (!o && !busy) setPendingOp(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive">
              {isTurn ? "근무표 변경 확인" : "교번선택 변경 확인"}
            </DialogTitle>
            <DialogDescription>
              {pendingOp ? describeOp(pendingOp, arr) : null}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3 text-sm">
            {anchors.length > 0 && pendingOp && isDestructiveOp(pendingOp) && (
              <p>
                이 교번을 사용하는{" "}
                <span className="font-semibold text-foreground">
                  {anchors.length}명
                </span>
                의 근무표가 이후로 바뀝니다. 되돌리기는 없습니다.
              </p>
            )}
            {preview && preview.broken.length > 0 && (
              <div className="rounded-md border border-destructive/50 bg-destructive/10 p-2 text-xs">
                <p className="font-semibold text-destructive">
                  이 직원들의 기준 근무번호가 교번순서에서 사라져 근무표가
                  계산되지 않습니다
                </p>
                {preview.broken.map((b) => (
                  <p key={b.shift} className="text-destructive">
                    {b.shift}: {formatNames(b.names)}
                  </p>
                ))}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setPendingOp(null)}
              >
                취소
              </Button>
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() => pendingOp && doApplyOp(pendingOp)}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "변경"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
