import { type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";

export interface SearchableOption {
  value: string;
  label: string;
  sublabel?: string;
  searchText?: string;
}

function normalizeSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[_\-./\\]+/g, " ")
    .toLowerCase();
}

export interface SearchableOptionGroup {
  label: string;
  items: SearchableOption[];
}

export interface SearchableSelectProps {
  ariaLabel: string;
  value: string;
  onChange: (value: string) => void;
  groups?: SearchableOptionGroup[];
  options?: SearchableOption[];
  searchPlaceholder?: string;
  className?: string;
  usePortal?: boolean;
}

export function SearchableSelect({
  ariaLabel,
  value,
  onChange,
  groups,
  options,
  searchPlaceholder,
  className,
  usePortal = false,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [portalPos, setPortalPos] = useState<{ top: number; left: number; width: number } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);

  const allItems = useMemo(() => {
    if (groups && groups.length > 0) {
      return groups.flatMap((g) => g.items);
    }
    return options ?? [];
  }, [groups, options]);

  const selectedOption = useMemo(
    () => allItems.find((item) => item.value === value) ?? allItems[0],
    [allItems, value],
  );

  const tokens = useMemo(
    () =>
      normalizeSearch(query)
        .trim()
        .split(/\s+/)
        .filter((t) => t.length > 0),
    [query],
  );

  const filteredGroups = useMemo(() => {
    if (!groups || groups.length === 0) return [];
    if (tokens.length === 0) return groups.filter((g) => g.items.length > 0);
    return groups
      .map((group) => ({
        label: group.label,
        items: group.items.filter((item) => {
          const haystack = normalizeSearch(
            `${item.label} ${item.sublabel ?? ""} ${item.searchText ?? ""} ${group.label}`,
          );
          return tokens.every((tok) => haystack.includes(tok));
        }),
      }))
      .filter((group) => group.items.length > 0);
  }, [groups, tokens]);

  const filteredOptions = useMemo(() => {
    if (groups && groups.length > 0) return [];
    const list = options ?? [];
    if (tokens.length === 0) return list;
    return list.filter((opt) => {
      const haystack = normalizeSearch(
        `${opt.label} ${opt.sublabel ?? ""} ${opt.searchText ?? ""}`,
      );
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [groups, options, tokens]);

  const flatFiltered = useMemo(() => {
    if (groups && groups.length > 0) {
      return filteredGroups.flatMap((g) => g.items);
    }
    return filteredOptions;
  }, [groups, filteredGroups, filteredOptions]);

  const computePortalPos = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const popWidth = Math.max(280, Math.min(360, Math.round(rect.width) + 60));
    const maxLeft = Math.max(8, window.innerWidth - popWidth - 12);
    const left = Math.round(Math.min(Math.max(8, rect.left), maxLeft));
    const top = Math.round(Math.min(rect.bottom + 4, Math.max(8, window.innerHeight - 360)));
    return { top, left, width: popWidth };
  }, []);

  useLayoutEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (justOpened) {
      window.dispatchEvent(
        new CustomEvent("studio:menu-open", { detail: containerRef.current }),
      );
      setQuery("");
      const selectedIdx = allItems.findIndex((item) => item.value === value);
      setHighlightIdx(selectedIdx >= 0 ? selectedIdx : 0);
      if (usePortal) {
        const nextPos = computePortalPos();
        if (nextPos) setPortalPos(nextPos);
      }
      requestAnimationFrame(() => {
        inputRef.current?.focus({ preventScroll: true });
        const list = listRef.current;
        const activeOption = list?.querySelector<HTMLElement>(
          '[role="option"][aria-selected="true"]',
        );
        if (list && activeOption) {
          const targetTop =
            activeOption.offsetTop - list.clientHeight / 2 + activeOption.offsetHeight / 2;
          list.scrollTop = Math.max(0, targetTop);
        }
      });
    }
  }, [open, allItems, value, usePortal, computePortalPos]);

  useLayoutEffect(() => {
    if (!open || !usePortal) {
      setPortalPos(null);
      return;
    }
    const updatePos = (e?: Event) => {
      if (e && e.type === "scroll" && popoverRef.current?.contains(e.target as Node)) {
        return;
      }
      const next = computePortalPos();
      if (!next) return;
      setPortalPos((prev) =>
        prev && prev.top === next.top && prev.left === next.left && prev.width === next.width
          ? prev
          : next,
      );
    };
    updatePos();
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [open, usePortal, computePortalPos]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      const inContainer = containerRef.current?.contains(target);
      const inPopover = popoverRef.current?.contains(target);
      if (!inContainer && !inPopover) {
        setOpen(false);
      }
    };
    const handleOtherMenuOpen = (e: Event) => {
      const source = (e as CustomEvent<HTMLElement | null>).detail;
      if (source !== containerRef.current) {
        setOpen(false);
      }
    };
    const handleEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    window.addEventListener("studio:menu-open", handleOtherMenuOpen);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
      window.removeEventListener("studio:menu-open", handleOtherMenuOpen);
    };
  }, [open]);

  const selectItem = (val: string) => {
    onChange(val);
    setOpen(false);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      return;
    }
    if (flatFiltered.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIdx((prev) => (prev + 1) % flatFiltered.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIdx((prev) => (prev - 1 + flatFiltered.length) % flatFiltered.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = flatFiltered[Math.min(highlightIdx, flatFiltered.length - 1)];
      if (target) {
        selectItem(target.value);
      }
    }
  };

  const testIdPrefix = ariaLabel.toLowerCase().replace(/\s+/g, "-");
  let runningIdx = 0;

  return (
    <div className={`searchable-select-wrap ${className ?? ""}`} ref={containerRef}>
      <select
        aria-label={ariaLabel}
        className="sr-only-select"
        tabIndex={-1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {groups && groups.length > 0
          ? groups.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.items.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </optgroup>
            ))
          : (options ?? []).map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
      </select>

      <button
        type="button"
        className="studio-select searchable-select-trigger"
        aria-label={`${ariaLabel} Trigger`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          setOpen((prev) => {
            const next = !prev;
            if (next && usePortal) {
              const pos = computePortalPos();
              if (pos) setPortalPos(pos);
            }
            return next;
          });
        }}
      >
        {selectedOption?.label ?? "Select..."}
      </button>

      {open &&
        (() => {
          const resolvedPortalPos = usePortal ? (portalPos ?? computePortalPos()) : null;
          if (usePortal && !resolvedPortalPos) return null;
          const popoverEl = (
            <div
              ref={popoverRef}
              className="searchable-select-popover"
              data-testid={`${testIdPrefix}-popover`}
              style={
                usePortal && resolvedPortalPos
                  ? {
                      position: "fixed",
                      top: `${resolvedPortalPos.top}px`,
                      left: `${resolvedPortalPos.left}px`,
                      width: `${resolvedPortalPos.width}px`,
                      zIndex: 2500,
                    }
                  : undefined
              }
            >
              <div className="searchable-select-search-row">
                <Search size={13} className="searchable-select-icon" />
                <input
                  ref={inputRef}
                  type="text"
                  className="studio-input searchable-select-input"
                  aria-label={`${ariaLabel} Search`}
                  placeholder={searchPlaceholder ?? "Pesquisar..."}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setHighlightIdx(0);
                  }}
                  onKeyDown={handleKeyDown}
                />
                {query.length > 0 && (
                  <button
                    type="button"
                    className="searchable-select-clear"
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery("");
                      setHighlightIdx(0);
                      inputRef.current?.focus({ preventScroll: true });
                    }}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <div
                ref={listRef}
                className="searchable-select-list"
                role="listbox"
                aria-label={`${ariaLabel} Options`}
              >
                {flatFiltered.length === 0 ? (
                  <div className="searchable-select-empty">Nenhum resultado encontrado</div>
                ) : groups && groups.length > 0 ? (
                  filteredGroups.map((group) => (
                    <div key={group.label} className="searchable-select-group">
                      <div className="searchable-select-group-label">{group.label}</div>
                      {group.items.map((item) => {
                        const idx = runningIdx++;
                        const isSelected = item.value === value;
                        const isHighlighted = idx === highlightIdx;
                        return (
                          <button
                            key={item.value}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            className={`searchable-select-option ${isSelected ? "active" : ""} ${
                              isHighlighted ? "highlighted" : ""
                            }`}
                            onMouseEnter={() => setHighlightIdx(idx)}
                            onClick={() => selectItem(item.value)}
                          >
                            <span className="searchable-select-option-label">{item.label}</span>
                            {item.sublabel && (
                              <span className="searchable-select-option-sub">{item.sublabel}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ))
                ) : (
                  filteredOptions.map((opt, idx) => {
                    const isSelected = opt.value === value;
                    const isHighlighted = idx === highlightIdx;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`searchable-select-option ${isSelected ? "active" : ""} ${
                          isHighlighted ? "highlighted" : ""
                        }`}
                        onMouseEnter={() => setHighlightIdx(idx)}
                        onClick={() => selectItem(opt.value)}
                      >
                        <span className="searchable-select-option-label">{opt.label}</span>
                        {opt.sublabel && (
                          <span className="searchable-select-option-sub">{opt.sublabel}</span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          );
          return usePortal && typeof document !== "undefined"
            ? createPortal(popoverEl, document.body)
            : popoverEl;
        })()}
    </div>
  );
}
