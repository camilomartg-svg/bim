export type CalendarMode = 'calendario' | 'oficina' | 'obra';

export interface DaySchedule {
    enabled: boolean;
    start: string; // HH:MM
    end: string;   // HH:MM
}

export interface WorkCalendarConfig {
    mode: CalendarMode;
    /** Indexed 0 (Sunday) .. 6 (Saturday) matching Date.prototype.getUTCDay() */
    days: Record<number, DaySchedule>;
}

const DAY_NAMES_ES: Array<{ dow: number; name: string; short: string }> = [
    { dow: 1, name: 'Lunes', short: 'Lun' },
    { dow: 2, name: 'Martes', short: 'Mar' },
    { dow: 3, name: 'Miércoles', short: 'Mié' },
    { dow: 4, name: 'Jueves', short: 'Jue' },
    { dow: 5, name: 'Viernes', short: 'Vie' },
    { dow: 6, name: 'Sábado', short: 'Sáb' },
    { dow: 0, name: 'Domingo', short: 'Dom' }
];

export function buildDefaultCalendarConfig(mode: CalendarMode = 'calendario'): WorkCalendarConfig {
    const days: Record<number, DaySchedule> = {};
    for (let d = 0; d <= 6; d++) {
        if (mode === 'oficina') {
            days[d] = {
                enabled: d >= 1 && d <= 5,
                start: '08:00',
                end: '17:00'
            };
        } else if (mode === 'obra') {
            days[d] = {
                enabled: d >= 1 && d <= 6,
                start: '07:00',
                end: d === 6 ? '13:00' : '17:00'
            };
        } else {
            days[d] = {
                enabled: true,
                start: '07:00',
                end: '17:00'
            };
        }
    }
    return { mode, days };
}

export function isWorkingDateStr(dateStr: string, cfg: WorkCalendarConfig): boolean {
    const t = Date.parse(dateStr + 'T00:00:00Z');
    if (!Number.isFinite(t)) return true;
    const dow = new Date(t).getUTCDay();
    const dayCfg = cfg?.days?.[dow];
    return dayCfg ? Boolean(dayCfg.enabled) : true;
}

export function getDayScheduleLabel(dateStr: string, cfg: WorkCalendarConfig): string {
    const t = Date.parse(dateStr + 'T00:00:00Z');
    if (!Number.isFinite(t)) return '';
    const dow = new Date(t).getUTCDay();
    const dayCfg = cfg?.days?.[dow];
    if (!dayCfg || !dayCfg.enabled) return 'No laborable';
    return `${dayCfg.start} - ${dayCfg.end}`;
}

export function getIsoWeekNumberUtc(date: Date): number {
    const tmp = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const dayNum = tmp.getUTCDay() || 7;
    tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
    return Math.ceil((((tmp.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
}

const MONTH_SHORT_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

/**
 * Renders an adaptive 4-tier calendar ruler (Years -> Months -> Weeks -> Days)
 * zoomed to [zoomStartIdx, zoomEndIdx].
 */
export function renderCalendarRulerHtml(
    timelineDays: string[],
    activeIndex: number,
    cfg: WorkCalendarConfig,
    zoomStartIdx: number = 0,
    zoomEndIdx: number = -1
): string {
    if (!timelineDays || timelineDays.length === 0) return '';

    const zStart = Math.max(0, Math.min(timelineDays.length - 1, zoomStartIdx));
    const zEnd = zoomEndIdx < 0
        ? timelineDays.length - 1
        : Math.max(zStart, Math.min(timelineDays.length - 1, zoomEndIdx));

    const visibleSpan = zEnd - zStart + 1;

    // Adaptive zoom granularity:
    // - Far (> 180 steps): Years + Months
    // - Mid (46..180 steps): Years + Months + Weeks
    // - Close (<= 45 steps): Meses + Semanas + Días
    const showDays = visibleSpan <= 45;
    const showWeeks = visibleSpan <= 180;
    const showYears = visibleSpan > 45;

    let indices: number[] = [];
    const maxCells = 75;
    if (visibleSpan <= maxCells) {
        for (let i = zStart; i <= zEnd; i++) indices.push(i);
    } else {
        const step = (visibleSpan - 1) / (maxCells - 1);
        const used = new Set<number>();
        for (let k = 0; k < maxCells; k++) {
            used.add(zStart + Math.round(k * step));
        }
        if (activeIndex >= zStart && activeIndex <= zEnd) used.add(activeIndex);
        indices = Array.from(used).sort((a, b) => a - b);
    }

    const total = indices.length;

    interface SpanBucket {
        label: string;
        count: number;
        firstIdx: number;
    }

    const years: SpanBucket[] = [];
    const months: SpanBucket[] = [];
    const weeks: SpanBucket[] = [];

    const pushBucket = (arr: SpanBucket[], label: string, origIdx: number) => {
        if (arr.length > 0 && arr[arr.length - 1].label === label) {
            arr[arr.length - 1].count++;
        } else {
            arr.push({ label, count: 1, firstIdx: origIdx });
        }
    };

    const dayCells = indices.map((origIdx) => {
        const ds = timelineDays[origIdx];
        const d = new Date(ds + 'T00:00:00Z');
        const y = String(d.getUTCFullYear());
        const m = `${MONTH_SHORT_ES[d.getUTCMonth()]} ${y.slice(-2)}`;
        const w = `Sem ${getIsoWeekNumberUtc(d)}`;
        const dayNum = String(d.getUTCDate()).padStart(2, '0');
        const isActive = origIdx === activeIndex;
        const isWork = isWorkingDateStr(ds, cfg);
        const sched = getDayScheduleLabel(ds, cfg);

        pushBucket(years, y, origIdx);
        pushBucket(months, m, origIdx);
        pushBucket(weeks, w, origIdx);

        if (!showDays) return '';

        return `
            <button type="button" class="s-cal-day-btn" data-cal-idx="${origIdx}" title="${ds} · ${sched}" style="
                flex: 1 0 0; min-width: 18px; height: 22px; border: none; border-right: 1px solid var(--border-color);
                background: ${isActive ? '#2563eb' : (isWork ? 'transparent' : 'rgba(148,163,184,0.16)')};
                color: ${isActive ? '#ffffff' : (isWork ? 'var(--text-dark-gray)' : '#94a3b8')};
                font-size: 9px; font-weight: ${isActive ? '800' : '600'}; font-family: monospace;
                cursor: pointer; padding: 0 1px; display: flex; align-items: center; justify-content: center;
            ">${dayNum}</button>
        `;
    }).join('');

    const renderTier = (buckets: SpanBucket[], bg: string, fontSize: string, fontWeight: string, clickable: boolean) =>
        buckets.map((b) => `
            <div ${clickable ? `class="s-cal-day-btn" data-cal-idx="${b.firstIdx}"` : ''} style="
                flex: ${b.count} 0 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
                text-align: center; font-size: ${fontSize}; font-weight: ${fontWeight};
                padding: 2px 4px; border-right: 1px solid var(--border-color); background: ${bg};
                color: var(--text-dark-gray); ${clickable ? 'cursor: pointer;' : ''}
            ">${b.label}</div>
        `).join('');

    return `
        <div class="s-calendar-ruler" style="margin-top: 6px; border: 1px solid var(--border-color); border-radius: 6px; overflow-x: auto; background: var(--card-bg);">
            <div style="min-width: ${Math.max(420, total * (showDays ? 20 : 10))}px; display: flex; flex-direction: column;">
                ${showYears ? `<div style="display: flex; border-bottom: 1px solid var(--border-color);">${renderTier(years, 'rgba(15, 23, 42, 0.06)', '9px', '800', !showWeeks)}</div>` : ''}
                <div style="display: flex; ${showWeeks || showDays ? 'border-bottom: 1px solid var(--border-color);' : ''}">
                    ${renderTier(months, 'rgba(37, 99, 235, 0.05)', '9px', '700', !showWeeks && !showDays)}
                </div>
                ${showWeeks ? `<div style="display: flex; ${showDays ? 'border-bottom: 1px solid var(--border-color);' : ''}">${renderTier(weeks, 'rgba(16, 185, 129, 0.05)', '8px', '700', !showDays)}</div>` : ''}
                ${showDays ? `<div style="display: flex;">${dayCells}</div>` : ''}
            </div>
        </div>
    `;
}

export function renderTimelineZoomSliderHtml(
    timelineDays: string[],
    zoomStartIdx: number,
    zoomEndIdx: number
): string {
    if (!timelineDays || timelineDays.length < 2) return '';
    const maxIdx = timelineDays.length - 1;
    const zStart = Math.max(0, Math.min(maxIdx, zoomStartIdx));
    const zEnd = Math.max(zStart, Math.min(maxIdx, zoomEndIdx));

    const leftPct = (zStart / maxIdx) * 100;
    const rightPct = (zEnd / maxIdx) * 100;
    const fmt = (ds: string) => new Date(ds + 'T00:00:00Z').toLocaleDateString('es-CO', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC'
    });
    const isZoomed = zStart > 0 || zEnd < maxIdx;

    return `
        <div class="s-zoom-slider-wrap" style="margin-top: 6px; display: flex; align-items: center; gap: 12px; padding: 2px 4px;">
            <div style="font-size: 10px; color: var(--text-med-gray); white-space: nowrap; display: flex; align-items: center; gap: 6px;">
                <i class="fa-solid fa-magnifying-glass" style="font-size: 10px; opacity: 0.7;"></i>
                <span>Zoom: <strong style="color: var(--text-dark-gray);">${fmt(timelineDays[zStart])}</strong> – <strong style="color: var(--text-dark-gray);">${fmt(timelineDays[zEnd])}</strong></span>
            </div>
            <div id="s-zoom-track" style="position: relative; flex: 1; height: 20px; display: flex; align-items: center; user-select: none; touch-action: none;">
                <div style="position: absolute; left: 0; right: 0; height: 2px; background: #e2e8f0; border-radius: 2px;"></div>
                <div id="s-zoom-range-bar" style="position: absolute; left: ${leftPct.toFixed(2)}%; width: ${Math.max(0, rightPct - leftPct).toFixed(2)}%; height: 3px; background: #64748b; border-radius: 2px; cursor: grab;"></div>
                <button type="button" id="s-zoom-handle-start" title="Acercar/alejar inicio" style="position: absolute; left: ${leftPct.toFixed(2)}%; transform: translateX(-50%); width: 14px; height: 14px; border-radius: 50%; background: #ffffff; border: 2px solid #475569; box-shadow: 0 1px 3px rgba(0,0,0,0.2); cursor: ew-resize; padding: 0;"></button>
                <button type="button" id="s-zoom-handle-end" title="Acercar/alejar fin" style="position: absolute; left: ${rightPct.toFixed(2)}%; transform: translateX(-50%); width: 14px; height: 14px; border-radius: 50%; background: #ffffff; border: 2px solid #475569; box-shadow: 0 1px 3px rgba(0,0,0,0.2); cursor: ew-resize; padding: 0;"></button>
            </div>
            ${isZoomed ? `<button type="button" id="s-zoom-reset-btn" class="q-btn-xs" style="font-size: 10px; padding: 2px 7px; border-radius: 4px; border: 1px solid var(--border-color); background: var(--card-bg); cursor: pointer; font-weight: 700;">Ver todo</button>` : ''}
        </div>
    `;
}

export function openWorkCalendarModal(
    currentCfg: WorkCalendarConfig,
    onSave: (nextCfg: WorkCalendarConfig) => void
) {
    const existing = document.getElementById('s-work-calendar-modal');
    if (existing) existing.remove();

    let draft: WorkCalendarConfig = JSON.parse(JSON.stringify(currentCfg));

    const overlay = document.createElement('div');
    overlay.id = 's-work-calendar-modal';
    overlay.style.cssText = `
        position: fixed; inset: 0; z-index: 9900; background: rgba(15, 23, 42, 0.55);
        display: flex; align-items: center; justify-content: center; backdrop-filter: blur(3px);
        font-family: system-ui, -apple-system, sans-serif;
    `;

    const computeWeeklyHours = () => {
        let totalMins = 0;
        for (let d = 0; d <= 6; d++) {
            const ds = draft.days[d];
            if (!ds || !ds.enabled) continue;
            const [sh, sm] = (ds.start || '08:00').split(':').map(Number);
            const [eh, em] = (ds.end || '17:00').split(':').map(Number);
            const diff = (eh * 60 + em) - (sh * 60 + sm);
            if (diff > 0) totalMins += diff;
        }
        return (Math.round((totalMins / 60) * 10) / 10).toFixed(1);
    };

    const renderBody = () => {
        const modeBtnStyle = (m: CalendarMode) => `
            flex: 1; padding: 7px 10px; border-radius: 8px; font-size: 11px; font-weight: 700; cursor: pointer;
            border: 1px solid ${draft.mode === m ? '#0f172a' : '#cbd5e1'};
            background: ${draft.mode === m ? '#0f172a' : '#f8fafc'};
            color: ${draft.mode === m ? '#ffffff' : '#334155'};
        `;

        const rowsHtml = DAY_NAMES_ES.map((d) => {
            const ds = draft.days[d.dow] || { enabled: true, start: '08:00', end: '17:00' };
            return `
                <tr style="border-bottom: 1px solid #e2e8f0;">
                    <td style="padding: 6px 8px; font-weight: 700; font-size: 12px; color: #0f172a;">
                        <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
                            <input type="checkbox" class="cal-day-chk" data-dow="${d.dow}" ${ds.enabled ? 'checked' : ''} />
                            <span>${d.name}</span>
                        </label>
                    </td>
                    <td style="padding: 6px 8px;">
                        <input type="time" class="cal-day-start" data-dow="${d.dow}" value="${ds.start}" ${!ds.enabled ? 'disabled' : ''} style="padding: 4px 6px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 11px;" />
                    </td>
                    <td style="padding: 6px 8px;">
                        <input type="time" class="cal-day-end" data-dow="${d.dow}" value="${ds.end}" ${!ds.enabled ? 'disabled' : ''} style="padding: 4px 6px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 11px;" />
                    </td>
                </tr>
            `;
        }).join('');

        overlay.innerHTML = `
            <div style="background:#ffffff; color:#0f172a; border-radius:14px; width:480px; max-width:95vw; box-shadow:0 20px 50px rgba(0,0,0,0.3); overflow:hidden;">
                <div style="padding:12px 16px; background:#0f172a; color:#fff; display:flex; align-items:center; justify-content:space-between;">
                    <div style="font-weight:800; font-size:13px; display:flex; align-items:center; gap:8px;">
                        <i class="fa-solid fa-calendar-days" style="color:#38bdf8;"></i> Configuración de Calendario y Jornada
                    </div>
                    <button type="button" id="cal-modal-close" style="background:none; border:none; color:#94a3b8; font-size:18px; cursor:pointer;">&times;</button>
                </div>
                <div style="padding:14px 16px; display:flex; flex-direction:column; gap:12px; font-size:12px;">
                    <div>
                        <div style="font-size:11px; font-weight:700; color:#475569; margin-bottom:6px; text-transform:uppercase;">Tipo de días para el conteo de avance</div>
                        <div style="display:flex; gap:6px;">
                            <button type="button" class="cal-mode-btn" data-mode="calendario" style="${modeBtnStyle('calendario')}">Calendario (L-D)</button>
                            <button type="button" class="cal-mode-btn" data-mode="oficina" style="${modeBtnStyle('oficina')}">Oficina (L-V)</button>
                            <button type="button" class="cal-mode-btn" data-mode="obra" style="${modeBtnStyle('obra')}">Obra (L-S)</button>
                        </div>
                    </div>

                    <div style="border:1px solid #e2e8f0; border-radius:10px; overflow:hidden;">
                        <table style="width:100%; border-collapse:collapse;">
                            <thead style="background:#f8fafc; font-size:10px; text-transform:uppercase; color:#64748b;">
                                <tr>
                                    <th style="padding:7px 8px; text-align:left;">Día</th>
                                    <th style="padding:7px 8px; text-align:left;">Inicio</th>
                                    <th style="padding:7px 8px; text-align:left;">Fin</th>
                                </tr>
                            </thead>
                            <tbody>${rowsHtml}</tbody>
                        </table>
                    </div>

                    <div style="display:flex; align-items:center; justify-content:space-between; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:8px 10px; font-size:11px;">
                        <span style="color:#475569; font-weight:600;">Total jornada semanal configurada:</span>
                        <span id="cal-weekly-hours" style="font-weight:800; font-family:monospace; color:#0f172a;">${computeWeeklyHours()} h / semana</span>
                    </div>
                </div>
                <div style="padding:10px 16px; background:#f8fafc; border-top:1px solid #e2e8f0; display:flex; justify-content:flex-end; gap:8px;">
                    <button type="button" id="cal-modal-cancel" style="padding:6px 12px; border:1px solid #cbd5e1; background:#fff; color:#334155; border-radius:6px; font-weight:600; cursor:pointer; font-size:12px;">Cancelar</button>
                    <button type="button" id="cal-modal-save" style="padding:6px 14px; border:none; background:#0f172a; color:#fff; border-radius:6px; font-weight:700; cursor:pointer; font-size:12px;">Guardar Calendario</button>
                </div>
            </div>
        `;

        overlay.querySelectorAll('.cal-mode-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const m = btn.getAttribute('data-mode') as CalendarMode;
                if (m) {
                    draft = buildDefaultCalendarConfig(m);
                    renderBody();
                }
            });
        });

        overlay.querySelectorAll('.cal-day-chk').forEach((chk) => {
            chk.addEventListener('change', (e) => {
                const dow = Number((e.target as HTMLInputElement).getAttribute('data-dow'));
                if (draft.days[dow]) {
                    draft.days[dow].enabled = (e.target as HTMLInputElement).checked;
                    renderBody();
                }
            });
        });

        overlay.querySelectorAll('.cal-day-start').forEach((inp) => {
            inp.addEventListener('change', (e) => {
                const dow = Number((e.target as HTMLInputElement).getAttribute('data-dow'));
                if (draft.days[dow]) {
                    draft.days[dow].start = (e.target as HTMLInputElement).value || '08:00';
                    const hrsEl = overlay.querySelector('#cal-weekly-hours');
                    if (hrsEl) hrsEl.textContent = `${computeWeeklyHours()} h / semana`;
                }
            });
        });

        overlay.querySelectorAll('.cal-day-end').forEach((inp) => {
            inp.addEventListener('change', (e) => {
                const dow = Number((e.target as HTMLInputElement).getAttribute('data-dow'));
                if (draft.days[dow]) {
                    draft.days[dow].end = (e.target as HTMLInputElement).value || '17:00';
                    const hrsEl = overlay.querySelector('#cal-weekly-hours');
                    if (hrsEl) hrsEl.textContent = `${computeWeeklyHours()} h / semana`;
                }
            });
        });

        overlay.querySelector('#cal-modal-close')?.addEventListener('click', () => overlay.remove());
        overlay.querySelector('#cal-modal-cancel')?.addEventListener('click', () => overlay.remove());
        overlay.querySelector('#cal-modal-save')?.addEventListener('click', () => {
            onSave(draft);
            overlay.remove();
        });
    };

    document.body.appendChild(overlay);
    renderBody();
}
