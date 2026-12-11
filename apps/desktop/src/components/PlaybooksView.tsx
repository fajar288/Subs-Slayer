import { useMemo, useState } from "react";
import { BookOpen, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nContext";
import type { VendorPlaybookDto } from "@/lib/ipc";

interface PlaybooksViewProps {
  playbooks: VendorPlaybookDto[];
  loading: boolean;
  onOpenPlaybook: (playbook: VendorPlaybookDto) => void;
  onTrackFromPlaybook: (playbook: VendorPlaybookDto) => void;
}

export function PlaybooksView({
  playbooks,
  loading,
  onOpenPlaybook,
  onTrackFromPlaybook,
}: PlaybooksViewProps) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [difficulty, setDifficulty] = useState("all");

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const pb of playbooks) {
      set.add(pb.category);
    }
    return Array.from(set).sort();
  }, [playbooks]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return playbooks.filter((pb) => {
      if (category !== "all" && pb.category !== category) return false;
      if (difficulty !== "all" && pb.cancellation.difficulty !== difficulty) return false;
      if (!q) return true;
      return (
        pb.name.toLowerCase().includes(q) ||
        pb.id.toLowerCase().includes(q) ||
        pb.billing_descriptors.some((d) => d.toLowerCase().includes(q))
      );
    });
  }, [playbooks, search, category, difficulty]);

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t.playbooksTitle}</h1>
        <p className="mt-1 text-sm text-[var(--muted-foreground)]">{t.playbooksSubtitle}</p>
      </header>

      <div className="grid gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 sm:grid-cols-12">
        <div className="flex flex-col gap-1 sm:col-span-6">
          <label htmlFor="playbook-search" className="text-xs font-medium text-[var(--muted-foreground)]">
            {t.playbookSearchLabel}
          </label>
          <input
            id="playbook-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.playbookSearchPlaceholder}
            className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
          />
        </div>

        <div className="flex flex-col gap-1 sm:col-span-3">
          <label htmlFor="playbook-category" className="text-xs font-medium text-[var(--muted-foreground)]">
            {t.playbookCategoryLabel}
          </label>
          <select
            id="playbook-category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
          >
            <option value="all">{t.allCategories}</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1 sm:col-span-3">
          <label htmlFor="playbook-difficulty" className="text-xs font-medium text-[var(--muted-foreground)]">
            {t.playbookDifficultyLabel}
          </label>
          <select
            id="playbook-difficulty"
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value)}
            className="min-h-11 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 text-sm"
          >
            <option value="all">{t.allDifficulties}</option>
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="h-40 animate-pulse rounded-lg border border-[var(--border)] bg-[var(--surface)]" />
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface)] p-6 text-sm text-[var(--muted-foreground)]">
          No playbooks matched your search.
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {filtered.map((pb) => {
            const diffStyle =
              pb.cancellation.difficulty === "hard"
                ? "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-text)]"
                : pb.cancellation.difficulty === "medium"
                  ? "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning-text)]"
                  : "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-text)]";

            return (
              <article
                key={pb.id}
                className="flex flex-col justify-between gap-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4"
              >
                <div className="flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-semibold tracking-tight">{pb.name}</h2>
                      <div className="text-xs text-[var(--muted-foreground)]">
                        {pb.category} | {pb.cancellation.steps.length} steps
                      </div>
                    </div>
                    <span className={`rounded border px-2 py-0.5 text-xs font-semibold capitalize ${diffStyle}`}>
                      {pb.cancellation.difficulty}
                    </span>
                  </div>

                  {pb.cancellation.dark_patterns.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {pb.cancellation.dark_patterns.map((dp) => (
                        <span
                          key={dp}
                          className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-0.5 text-xs text-[var(--muted-foreground)]"
                        >
                          {dp.replaceAll("_", " ")}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
                  <Button size="sm" onClick={() => onOpenPlaybook(pb)}>
                    <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t.openSlayGuideBtn}</span>
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => onTrackFromPlaybook(pb)}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t.trackFromPlaybookBtn}</span>
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
