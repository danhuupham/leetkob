import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { LabSummary, MeResponse } from '../types';
import type { ResolvedColorScheme } from '../utils';
import type { TopSection } from './Header';
import {
  ActivityIcon,
  BookOpenIcon,
  MoonIcon,
  PlusIcon,
  SearchIcon,
  SunIcon,
  UsersIcon,
  XIcon,
} from './Icons';

interface CommandItem {
  id: string;
  group: string;
  label: string;
  subtitle?: string;
  badge?: string;
  keywords: string;
  icon: 'lab' | 'plus' | 'users' | 'ops' | 'theme';
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  me: MeResponse | null;
  labs: LabSummary[];
  resolvedTheme: ResolvedColorScheme;
  onSelectLab: (labId: number) => void;
  onOpenCreate: () => void;
  onNavigateSection: (section: TopSection) => void;
  onToggleTheme: () => void;
}

export function CommandPalette({
  open,
  onClose,
  me,
  labs,
  resolvedTheme,
  onSelectLab,
  onOpenCreate,
  onNavigateSection,
  onToggleTheme,
}: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const items = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [];

    if (me) {
      for (const lab of labs) {
        const status = lab.publishedAt ? 'Published' : lab.deadlinePassed ? 'Closed' : 'Open';
        list.push({
          id: `lab-${lab.id}`,
          group: 'Labs',
          label: `#${lab.id} · ${lab.title}`,
          subtitle: `${lab.classCode}${lab.classTitle ? ` — ${lab.classTitle}` : ''}`,
          badge: status,
          keywords:
            `${lab.id} ${lab.title} ${lab.classCode} ${lab.classTitle} ${status}`.toLowerCase(),
          icon: 'lab',
          run: () => onSelectLab(lab.id),
        });
      }

      list.push({
        id: 'nav-overview',
        group: 'Navigation',
        label: 'Go to Labs Overview',
        subtitle: 'Home dashboard and course summary',
        keywords: 'home overview welcome labs dashboard',
        icon: 'lab',
        run: () => onNavigateSection('labs'),
      });

      if (me.role !== 'student') {
        list.push({
          id: 'action-create-lab',
          group: 'Actions',
          label: 'Create New C++ Lab',
          subtitle: 'Configure hidden tests and constraint deductions',
          keywords: 'new create lab assignment',
          icon: 'plus',
          run: () => onOpenCreate(),
        });
      }

      if (me.role === 'admin') {
        list.push({
          id: 'nav-admin',
          group: 'Navigation',
          label: 'Classes & Roster Administration',
          subtitle: 'Manage sections, TAs, and student enrollment',
          keywords: 'admin classes roster users enroll',
          icon: 'users',
          run: () => onNavigateSection('admin'),
        });
        list.push({
          id: 'nav-ops',
          group: 'Navigation',
          label: 'Operations Telemetry & SLO Monitor',
          subtitle: 'Metrics, waterfall traces, alerts, and structured logs',
          keywords: 'ops telemetry metrics slo logs traces monitor',
          icon: 'ops',
          run: () => onNavigateSection('ops'),
        });
      }
    }

    list.push({
      id: 'action-theme',
      group: 'Appearance',
      label: resolvedTheme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme',
      subtitle: 'Adapts workspace surfaces while keeping code blocks dark',
      keywords: 'theme dark light mode appearance color scheme',
      icon: 'theme',
      run: () => onToggleTheme(),
    });

    return list;
  }, [labs, me, onNavigateSection, onOpenCreate, onSelectLab, onToggleTheme, resolvedTheme]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.subtitle?.toLowerCase().includes(q) ?? false) ||
        item.keywords.includes(q),
    );
  }, [items, query]);

  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setQuery('');
      setActiveIndex(0);
      if (!dialog.open) {
        dialog.showModal();
      }
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Fallback light-dismiss for browsers without native dialog closedby="any"
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && dialog.open) {
        dialog.close();
      }
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  function runItem(item: CommandItem) {
    onClose();
    item.run();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (filtered.length === 0 ? 0 : (prev + 1) % filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length,
      );
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      runItem(filtered[activeIndex]);
    }
  }

  function renderIcon(kind: CommandItem['icon']) {
    switch (kind) {
      case 'plus':
        return <PlusIcon />;
      case 'users':
        return <UsersIcon />;
      case 'ops':
        return <ActivityIcon />;
      case 'theme':
        return resolvedTheme === 'dark' ? <SunIcon /> : <MoonIcon />;
      default:
        return <BookOpenIcon />;
    }
  }

  const activeItemId = filtered[activeIndex] ? `cmd-opt-${filtered[activeIndex].id}` : undefined;

  return (
    <dialog
      ref={dialogRef}
      className="cmd-dialog"
      aria-labelledby="cmd-palette-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) {
          dialogRef.current.returnValue = '';
        }
        onClose();
      }}
    >
      <div className="cmd-surface">
        <div className="cmd-header">
          <h2 id="cmd-palette-title" className="sr-only">
            Quick navigation command palette
          </h2>
          <SearchIcon className="cmd-search-icon" />
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            aria-controls="cmd-results-list"
            aria-activedescendant={activeItemId}
            className="cmd-input"
            aria-label="Search labs, sections, and actions"
            placeholder="Jump to a lab, workspace, or action..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm icon-btn"
            aria-label="Close quick switcher"
            onClick={onClose}
          >
            <XIcon />
          </button>
        </div>

        <div className="cmd-body">
          {filtered.length === 0 ? (
            <div className="cmd-empty">No matching labs or commands for &ldquo;{query}&rdquo;.</div>
          ) : (
            <ul
              id="cmd-results-list"
              className="cmd-list"
              role="listbox"
              aria-label="Quick navigation results"
            >
              {filtered.map((item, idx) => (
                <li key={item.id} role="presentation">
                  <button
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    id={`cmd-opt-${item.id}`}
                    type="button"
                    role="option"
                    aria-selected={idx === activeIndex}
                    className={`cmd-item ${idx === activeIndex ? 'is-active' : ''}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => runItem(item)}
                  >
                    <span className="cmd-item-icon">{renderIcon(item.icon)}</span>
                    <span className="cmd-item-text">
                      <span className="cmd-item-label">{item.label}</span>
                      {item.subtitle && <span className="cmd-item-sub">{item.subtitle}</span>}
                    </span>
                    <span className="cmd-item-right">
                      {item.badge && <span className="pill">{item.badge}</span>}
                      <span className="cmd-group-tag">{item.group}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="cmd-footer">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> navigate · <kbd>Enter</kbd> open · <kbd>Esc</kbd> close
          </span>
          <span>LeeTKOB Quick Switcher</span>
        </div>
      </div>
    </dialog>
  );
}
