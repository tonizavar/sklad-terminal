import { liveSummary } from "@/lib/liveQueries";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { downloadText, formatDateTime } from "@/lib/terminal";
import { Button } from "@/components/ui/button";

function sizeLabel(bytes: number | null | undefined): string {
  if (!bytes) return "—";
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}

export default function Backups() {
  const utils = trpc.useUtils();
  const list = trpc.backups.list.useQuery(undefined, liveSummary);
  const create = trpc.backups.create.useMutation();
  const remove = trpc.backups.remove.useMutation();

  async function onCreate() {
    try {
      const res = await create.mutateAsync();
      toast.success(res.reused ? "Свежая копия уже есть (моложе 15 минут)" : `Копия создана: ${res.name}`);
      utils.backups.list.invalidate();
    } catch {
      toast.error("Не удалось создать копию");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={onCreate} disabled={create.isPending} className="h-11">
          {create.isPending ? "Создание…" : "Создать снимок"}
        </Button>
        <p className="text-sm text-muted-foreground">
          Снимок содержит парк, историю и журнал. Хранятся 30 суток в этой же базе — это не замена внешнему бэкапу.
        </p>
      </div>

      <div className="overflow-auto border border-border">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 bg-card">
            <tr className="text-left">
              <th className="micro-label border-b border-border px-3 py-2">Копия</th>
              <th className="micro-label border-b border-border px-3 py-2">Создана</th>
              <th className="micro-label border-b border-border px-3 py-2">Размер</th>
              <th className="micro-label border-b border-border px-3 py-2 text-right">Действия</th>
            </tr>
          </thead>
          <tbody>
            {list.data?.map((b) => (
              <BackupRow
                key={b.name}
                name={b.name}
                createdAt={b.createdAt}
                size={b.size}
                onDelete={async () => {
                  try {
                    if (!window.confirm(`Удалить резервную копию «${b.name}»? Это действие нельзя отменить.`)) return;
                    await remove.mutateAsync({ name: b.name });
                    toast.success("Копия удалена");
                    await utils.backups.list.invalidate();
                  } catch {
                    toast.error("Не удалось удалить копию");
                  }
                }}
              />
            ))}
            {(list.isLoading || list.isError || list.isPaused) && (
              <tr><td colSpan={4} className="p-5 text-center text-muted-foreground" role="status">
                {list.isLoading ? "Загрузка…" : "Не удалось загрузить резервные копии."}
              </td></tr>
            )}
            {list.data?.length === 0 && !list.isError && !list.isPaused && (
              <tr>
                <td colSpan={4} className="px-3 py-10 text-center text-sm text-muted-foreground">
                  Копий пока нет. Создайте первый снимок.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function BackupRow({
  name,
  createdAt,
  size,
  onDelete,
}: {
  name: string;
  createdAt: Date;
  size: number;
  onDelete: () => Promise<void>;
}) {
  const utils = trpc.useUtils();
  const fetcher = trpc.backups.download.useQuery({ name }, { enabled: false });

  async function onDownload() {
    const res = await fetcher.refetch();
    if (res.isError || !res.data) {
      toast.error("Не удалось скачать копию");
      return;
    }
    downloadText(name, JSON.stringify(res.data, null, 2), "application/json");
    utils.backups.list.invalidate();
  }

  return (
    <tr className="border-b border-border/50">
      <td className="max-w-0 truncate px-3 py-2.5 font-mono text-xs">{name}</td>
      <td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">{formatDateTime(createdAt)}</td>
      <td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">{sizeLabel(size)}</td>
      <td className="px-3 py-2.5 text-right">
        <div className="flex justify-end gap-1">
          <Button variant="ghost" size="sm" onClick={onDownload} className="h-9">Скачать</Button>
          <Button variant="ghost" size="sm" onClick={onDelete} className="h-9 text-[hsl(var(--st-debt))]">Удалить</Button>
        </div>
      </td>
    </tr>
  );
}
