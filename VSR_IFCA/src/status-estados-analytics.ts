import { ConstructionStatus, ElementStatusSlice } from './partial-progress-manager';
import { getElementIntegratedName } from './status-charts-module';

export type EstadosGroupTab = 'categoria' | 'nivel' | 'material' | 'nombre';
export type EstadosMetricKey = 'volume' | 'area' | 'length' | 'count';
export type EstadosSortKey = 'total' | 'progress' | 'name';

export interface EstadosAnalyticsState {
    groupTab: EstadosGroupTab;
    metric: EstadosMetricKey;
    sortBy: EstadosSortKey;
    search: string;
}

export interface GroupStatusBucket {
    key: string;
    elementCount: number;
    elements: any[];
    totals: { count: number; area: number; length: number; volume: number };
    byStatus: Record<ConstructionStatus, { count: number; area: number; length: number; volume: number }>;
    executed: { count: number; area: number; length: number; volume: number };
    inProcess: { count: number; area: number; length: number; volume: number };
    pending: { count: number; area: number; length: number; volume: number };
    rejected: { count: number; area: number; length: number; volume: number };
    pctExecuted: number;
}

const EMPTY_DIM = () => ({ count: 0, area: 0, length: 0, volume: 0 });

const ALL_STATUSES: ConstructionStatus[] = [
    'NINGUNO',
    'EN PROGRESO',
    'PARA INSPECCIÓN',
    'APROBADO',
    'CERRADO',
    'RECHAZADO'
];

export const GROUP_TAB_LABELS: Record<EstadosGroupTab, { label: string; colTitle: string; icon: string }> = {
    categoria: { label: 'Por Categoría', colTitle: 'Categoría / Clasificación', icon: 'fa-layer-group' },
    nivel: { label: 'Por Nivel', colTitle: 'Nivel / Ubicación', icon: 'fa-building' },
    material: { label: 'Por Material', colTitle: 'Material Integrado', icon: 'fa-cubes' },
    nombre: { label: 'Por Nombre', colTitle: 'Nombre / Tipo Integrado', icon: 'fa-tag' }
};

export const METRIC_LABELS: Record<EstadosMetricKey, { label: string; unit: string; decimals: number }> = {
    count: { label: 'Elementos', unit: 'elem', decimals: 2 },
    area: { label: 'Área', unit: 'm²', decimals: 2 },
    length: { label: 'Longitud', unit: 'm', decimals: 2 },
    volume: { label: 'Volumen', unit: 'm³', decimals: 3 }
};

function escapeHtml(v: any): string {
    return String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

export function getElementGroupKey(el: any, groupTab: EstadosGroupTab): string {
    if (!el) return 'SIN DATO';
    switch (groupTab) {
        case 'categoria': {
            const c = String(el.classification || el.category || '').trim();
            return c && c !== '-' ? c : 'SIN CATEGORÍA';
        }
        case 'nivel': {
            const l = String(el.level || '').trim();
            return l && l !== '-' ? l : 'SIN NIVEL';
        }
        case 'material': {
            const m = String(el.material || '').trim();
            return m && m !== '-' ? m : 'SIN MATERIAL';
        }
        case 'nombre': {
            const n = String(getElementIntegratedName(el) || el.name || '').trim();
            return n && n !== '-' ? n : 'SIN NOMBRE';
        }
    }
}

export function formatMetricNumber(val: number, metric: EstadosMetricKey): string {
    if (!Number.isFinite(val) || Math.abs(val) < 1e-6) return '-';
    if (metric === 'count') {
        return Math.abs(val - Math.round(val)) < 1e-3
            ? Math.round(val).toLocaleString('es-CO')
            : val.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    const dec = METRIC_LABELS[metric].decimals;
    return val.toLocaleString('es-CO', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

export function formatMetricWithUnit(val: number, metric: EstadosMetricKey): string {
    if (!Number.isFinite(val) || Math.abs(val) < 1e-6) {
        return metric === 'count' ? '0 elem' : `0 ${METRIC_LABELS[metric].unit}`;
    }
    return `${formatMetricNumber(val, metric)} ${METRIC_LABELS[metric].unit}`;
}

export function computeGroupedEstadosStats(
    elements: any[],
    groupTab: EstadosGroupTab,
    metric: EstadosMetricKey,
    getBreakdown: (el: any) => ElementStatusSlice[],
    options?: { sortBy?: EstadosSortKey; search?: string }
): {
    groups: GroupStatusBucket[];
    overall: {
        totals: { count: number; area: number; length: number; volume: number };
        executed: { count: number; area: number; length: number; volume: number };
        inProcess: { count: number; area: number; length: number; volume: number };
        pending: { count: number; area: number; length: number; volume: number };
        rejected: { count: number; area: number; length: number; volume: number };
    };
} {
    const map = new Map<string, GroupStatusBucket>();
    const overall = {
        totals: EMPTY_DIM(),
        executed: EMPTY_DIM(),
        inProcess: EMPTY_DIM(),
        pending: EMPTY_DIM(),
        rejected: EMPTY_DIM()
    };

    const addDim = (target: { count: number; area: number; length: number; volume: number }, sl: ElementStatusSlice) => {
        target.count += sl.fraction;
        target.area += sl.area;
        target.length += sl.length;
        target.volume += sl.volume;
    };

    for (const el of elements) {
        const key = getElementGroupKey(el, groupTab);
        let bucket = map.get(key);
        if (!bucket) {
            const byStatus = {} as Record<ConstructionStatus, { count: number; area: number; length: number; volume: number }>;
            for (const st of ALL_STATUSES) byStatus[st] = EMPTY_DIM();
            bucket = {
                key,
                elementCount: 0,
                elements: [],
                totals: EMPTY_DIM(),
                byStatus,
                executed: EMPTY_DIM(),
                inProcess: EMPTY_DIM(),
                pending: EMPTY_DIM(),
                rejected: EMPTY_DIM(),
                pctExecuted: 0
            };
            map.set(key, bucket);
        }

        bucket.elementCount++;
        bucket.elements.push(el);

        const slices = getBreakdown(el);
        for (const sl of slices) {
            const st = sl.status || 'NINGUNO';
            addDim(bucket.totals, sl);
            addDim(overall.totals, sl);
            if (bucket.byStatus[st]) addDim(bucket.byStatus[st], sl);

            if (st === 'APROBADO' || st === 'CERRADO') {
                addDim(bucket.executed, sl);
                addDim(overall.executed, sl);
            } else if (st === 'EN PROGRESO' || st === 'PARA INSPECCIÓN') {
                addDim(bucket.inProcess, sl);
                addDim(overall.inProcess, sl);
            } else if (st === 'RECHAZADO') {
                addDim(bucket.rejected, sl);
                addDim(overall.rejected, sl);
            } else {
                addDim(bucket.pending, sl);
                addDim(overall.pending, sl);
            }
        }
    }

    let groups = Array.from(map.values());

    // Compute progress % on the active metric (fallback to count when active metric total is 0 for a group)
    for (const g of groups) {
        const denom = g.totals[metric] > 0 ? g.totals[metric] : g.totals.count;
        const num = g.totals[metric] > 0 ? g.executed[metric] : g.executed.count;
        g.pctExecuted = denom > 0 ? Math.min(100, Math.round((num / denom) * 1000) / 10) : 0;
    }

    const q = String(options?.search || '').trim().toLowerCase();
    if (q) {
        groups = groups.filter((g) => g.key.toLowerCase().includes(q));
    }

    const sortBy = options?.sortBy || 'total';
    groups.sort((a, b) => {
        if (sortBy === 'progress') {
            return b.pctExecuted - a.pctExecuted || (b.totals[metric] - a.totals[metric]) || b.elementCount - a.elementCount;
        }
        if (sortBy === 'name') {
            return a.key.localeCompare(b.key, 'es', { numeric: true, sensitivity: 'base' });
        }
        return (b.totals[metric] - a.totals[metric]) || (b.elementCount - a.elementCount) || a.key.localeCompare(b.key, 'es');
    });

    return { groups, overall };
}

export function renderEstadosAnalyticsHtml(
    elements: any[],
    state: EstadosAnalyticsState,
    getBreakdown: (el: any) => ElementStatusSlice[]
): { html: string; groups: GroupStatusBucket[] } {
    const isDark = typeof document !== 'undefined' && document.body.classList.contains('dark-mode');
    const borderCol = isDark ? '#334155' : '#e2e8f0';
    const cardBg = isDark ? '#0f172a' : '#ffffff';
    const subtleBg = isDark ? '#1e293b' : '#f8fafc';
    const textMain = isDark ? '#f1f5f9' : '#0f172a';
    const textSub = isDark ? '#94a3b8' : '#64748b';

    const { groups, overall } = computeGroupedEstadosStats(elements, state.groupTab, state.metric, getBreakdown, {
        sortBy: state.sortBy,
        search: state.search
    });

    const m = state.metric;
    const totalVal = overall.totals[m];
    const execVal = overall.executed[m];
    const procVal = overall.inProcess[m];
    const pendVal = overall.pending[m];
    const rejVal = overall.rejected[m];

    const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

    const tabsOrder: EstadosGroupTab[] = ['categoria', 'nivel', 'material', 'nombre'];
    const metricsOrder: EstadosMetricKey[] = ['count', 'area', 'length', 'volume'];

    const tabButtonsHtml = tabsOrder.map((tabKey) => {
        const meta = GROUP_TAB_LABELS[tabKey];
        const active = state.groupTab === tabKey;
        return `
            <button type="button" class="s-est-subtab" data-est-tab="${tabKey}" style="
                display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px;
                border-radius: 8px; font-size: 11px; font-weight: 700; cursor: pointer; transition: all 0.15s;
                border: 1px solid ${active ? '#0f172a' : borderCol};
                background: ${active ? (isDark ? '#f8fafc' : '#0f172a') : cardBg};
                color: ${active ? (isDark ? '#0f172a' : '#ffffff') : textSub};
            ">
                <i class="fa-solid ${meta.icon}" style="font-size: 11px;"></i>
                <span>${meta.label}</span>
            </button>
        `;
    }).join('');

    const metricPillsHtml = metricsOrder.map((mk) => {
        const active = state.metric === mk;
        return `
            <button type="button" class="s-est-metric-btn" data-est-metric="${mk}" style="
                padding: 4px 9px; border-radius: 6px; font-size: 10px; font-weight: 700; cursor: pointer;
                border: 1px solid ${active ? '#2563eb' : 'transparent'};
                background: ${active ? '#2563eb' : 'transparent'};
                color: ${active ? '#ffffff' : textSub};
            ">
                ${METRIC_LABELS[mk].label}
            </button>
        `;
    }).join('');

    const kpiCard = (title: string, pctNum: number, metricStr: string, accent: string, bgTint: string, extra?: string) => `
        <div style="background:${cardBg}; border:1px solid ${borderCol}; border-left: 3px solid ${accent}; border-radius:10px; padding:9px 11px; min-width:0;">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:6px;">
                <span style="font-size:10px; font-weight:800; text-transform:uppercase; letter-spacing:0.4px; color:${textSub};">${title}</span>
                <span style="font-size:11px; font-weight:900; color:${accent}; background:${bgTint}; padding:1px 6px; border-radius:999px;">${pctNum}%</span>
            </div>
            <div style="margin-top:4px; font-size:13px; font-weight:800; font-family:monospace; color:${textMain}; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                ${metricStr}
            </div>
            ${extra ? `<div style="margin-top:2px; font-size:10px; color:${textSub};">${extra}</div>` : ''}
        </div>
    `;

    const kpiStripHtml = `
        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap:8px; margin-bottom:10px;">
            ${kpiCard('Ejecutado (Aprob + Cerr)', pct(execVal, totalVal), formatMetricWithUnit(execVal, m), '#10b981', 'rgba(16,185,129,0.14)', `de ${formatMetricWithUnit(totalVal, m)}`)}
            ${kpiCard('En Proceso / Insp.', pct(procVal, totalVal), formatMetricWithUnit(procVal, m), '#f59e0b', 'rgba(245,158,11,0.14)', `de ${formatMetricWithUnit(totalVal, m)}`)}
            ${kpiCard('Pendiente (Ninguno)', pct(pendVal, totalVal), formatMetricWithUnit(pendVal, m), '#64748b', 'rgba(100,116,139,0.14)', `${groups.length} grupo(s) en esta vista`)}
            ${kpiCard('Rechazado', pct(rejVal, totalVal), formatMetricWithUnit(rejVal, m), '#ef4444', 'rgba(239,68,68,0.14)', `de ${formatMetricWithUnit(totalVal, m)}`)}
        </div>
    `;

    const meta = GROUP_TAB_LABELS[state.groupTab];
    const unit = METRIC_LABELS[m].unit;

    const statusColDefs: Array<{ status: ConstructionStatus; label: string; color: string; bold?: boolean }> = [
        { status: 'NINGUNO', label: 'Ninguno', color: textSub },
        { status: 'EN PROGRESO', label: 'En Progreso', color: '#d97706' },
        { status: 'PARA INSPECCIÓN', label: 'Para Inspección', color: '#2563eb' },
        { status: 'APROBADO', label: 'Aprobado', color: '#059669', bold: true },
        { status: 'CERRADO', label: 'Cerrado', color: '#15803d', bold: true },
        { status: 'RECHAZADO', label: 'Rechazado', color: '#dc2626' }
    ];

    const colTotals: Record<ConstructionStatus, number> = {
        'NINGUNO': 0,
        'EN PROGRESO': 0,
        'PARA INSPECCIÓN': 0,
        'APROBADO': 0,
        'CERRADO': 0,
        'RECHAZADO': 0
    };
    let filteredTotalMetric = 0;

    let rowsHtml = '';
    if (groups.length === 0) {
        rowsHtml = `<tr><td colspan="9" style="text-align:center; padding:18px; color:${textSub}; font-style:italic;">No hay grupos que coincidan con el filtro actual.</td></tr>`;
    } else {
        rowsHtml = groups.map((g, idx) => {
            const denom = g.totals[m] > 0 ? g.totals[m] : g.totals.count;
            const useKey: EstadosMetricKey = g.totals[m] > 0 ? m : 'count';
            const segPct = (st: ConstructionStatus) => denom > 0 ? Math.max(0, (g.byStatus[st][useKey] / denom) * 100) : 0;

            const pAprob = segPct('APROBADO');
            const pCerr = segPct('CERRADO');
            const pInsp = segPct('PARA INSPECCIÓN');
            const pProg = segPct('EN PROGRESO');
            const pRech = segPct('RECHAZADO');
            const pPend = Math.max(0, 100 - (pAprob + pCerr + pInsp + pProg + pRech));

            const barTooltip = `Aprobado: ${pAprob.toFixed(1)}% | Cerrado: ${pCerr.toFixed(1)}% | Inspección: ${pInsp.toFixed(1)}% | En Progreso: ${pProg.toFixed(1)}% | Rechazado: ${pRech.toFixed(1)}% | Pendiente: ${pPend.toFixed(1)}%`;

            filteredTotalMetric += g.totals[m];
            const statusCellsHtml = statusColDefs.map((col) => {
                const v = g.byStatus[col.status][m];
                colTotals[col.status] += v;
                return `<td style="text-align:right; font-family:monospace; color:${v > 0 ? col.color : textSub}; ${col.bold && v > 0 ? 'font-weight:700;' : ''}">${formatMetricNumber(v, m)}</td>`;
            }).join('');

            return `
                <tr class="s-est-group-row" data-est-group-idx="${idx}" style="cursor:pointer;" title="Haz clic para seleccionar este grupo en 3D">
                    <td style="font-weight:700; color:${textMain}; max-width:240px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(g.key)}">
                        ${escapeHtml(g.key)}
                    </td>
                    <td style="min-width:145px;">
                        <div style="display:flex; align-items:center; gap:7px;" title="${barTooltip}">
                            <div style="flex:1; height:8px; border-radius:999px; background:${isDark ? '#1e293b' : '#e2e8f0'}; overflow:hidden; display:flex;">
                                ${pAprob > 0 ? `<div style="width:${pAprob.toFixed(2)}%; background:#10b981;"></div>` : ''}
                                ${pCerr > 0 ? `<div style="width:${pCerr.toFixed(2)}%; background:#15803d;"></div>` : ''}
                                ${pInsp > 0 ? `<div style="width:${pInsp.toFixed(2)}%; background:#2563eb;"></div>` : ''}
                                ${pProg > 0 ? `<div style="width:${pProg.toFixed(2)}%; background:#f59e0b;"></div>` : ''}
                                ${pRech > 0 ? `<div style="width:${pRech.toFixed(2)}%; background:#ef4444;"></div>` : ''}
                            </div>
                            <span style="min-width:38px; text-align:right; font-size:10px; font-weight:800; font-family:monospace; color:${g.pctExecuted > 0 ? '#059669' : textSub};">${g.pctExecuted.toFixed(1)}%</span>
                        </div>
                    </td>
                    ${statusCellsHtml}
                    <td style="text-align:right; font-family:monospace; font-weight:800; color:${textMain};">${formatMetricNumber(g.totals[m], m)}</td>
                </tr>
            `;
        }).join('');

        const totalExecMetric = colTotals['APROBADO'] + colTotals['CERRADO'];
        const totalPctExec = filteredTotalMetric > 0 ? Math.round((totalExecMetric / filteredTotalMetric) * 1000) / 10 : 0;
        const totalStatusCellsHtml = statusColDefs.map((col) => {
            const v = colTotals[col.status];
            return `<td style="text-align:right; font-family:monospace; color:${v > 0 ? col.color : textSub};">${formatMetricNumber(v, m)}</td>`;
        }).join('');

        rowsHtml += `
            <tr style="background:${isDark ? '#1e293b' : '#e2e8f0'}; font-weight:800; border-top:2px solid ${borderCol};">
                <td>TOTAL (${groups.length})</td>
                <td style="text-align:right; font-family:monospace; font-size:10px; color:#059669;">${totalPctExec.toFixed(1)}% ejec.</td>
                ${totalStatusCellsHtml}
                <td style="text-align:right; font-family:monospace; color:${textMain};">${formatMetricNumber(filteredTotalMetric, m)}</td>
            </tr>
        `;
    }

    const html = `
        <div id="s-estados-analytics" style="margin-top:14px; border:1px solid ${borderCol}; border-radius:12px; background:${subtleBg}; padding:12px;">
            <!-- Sub-tabs + Metric Switcher -->
            <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-bottom:10px; padding-bottom:10px; border-bottom:1px solid ${borderCol};">
                <div style="display:flex; flex-wrap:wrap; align-items:center; gap:6px;">
                    ${tabButtonsHtml}
                </div>
                <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px;">
                    <div style="display:inline-flex; align-items:center; gap:2px; padding:2px; border-radius:8px; border:1px solid ${borderCol}; background:${cardBg};">
                        ${metricPillsHtml}
                    </div>
                    <select id="s-est-sort" class="q-select" style="font-size:10px; padding:4px 6px; border-radius:6px;" title="Ordenar grupos">
                        <option value="total" ${state.sortBy === 'total' ? 'selected' : ''}>Mayor ${METRIC_LABELS[m].label}</option>
                        <option value="progress" ${state.sortBy === 'progress' ? 'selected' : ''}>Mayor % Avance</option>
                        <option value="name" ${state.sortBy === 'name' ? 'selected' : ''}>Nombre A-Z</option>
                    </select>
                    <input type="text" id="s-est-search" class="q-input" value="${escapeHtml(state.search)}" placeholder="Filtrar ${meta.label.toLowerCase()}..." style="width:145px; font-size:11px; padding:4px 8px;" />
                </div>
            </div>

            <!-- KPI Cards -->
            ${kpiStripHtml}

            <!-- Legend -->
            <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px; font-size:10px; color:${textSub};">
                <div style="font-weight:700; text-transform:uppercase; letter-spacing:0.3px;">
                    Desglose ${meta.label} · Métrica activa: <span style="color:${textMain};">${METRIC_LABELS[m].label} (${METRIC_LABELS[m].unit})</span>
                </div>
                <div style="display:flex; flex-wrap:wrap; align-items:center; gap:10px;">
                    <span><span style="display:inline-block; width:8px; height:8px; border-radius:2px; background:#10b981; margin-right:3px;"></span>Aprobado</span>
                    <span><span style="display:inline-block; width:8px; height:8px; border-radius:2px; background:#15803d; margin-right:3px;"></span>Cerrado</span>
                    <span><span style="display:inline-block; width:8px; height:8px; border-radius:2px; background:#2563eb; margin-right:3px;"></span>Inspección</span>
                    <span><span style="display:inline-block; width:8px; height:8px; border-radius:2px; background:#f59e0b; margin-right:3px;"></span>En Progreso</span>
                    <span><span style="display:inline-block; width:8px; height:8px; border-radius:2px; background:#ef4444; margin-right:3px;"></span>Rechazado</span>
                    <span><span style="display:inline-block; width:8px; height:8px; border-radius:2px; background:#cbd5e1; margin-right:3px;"></span>Pendiente</span>
                </div>
            </div>

            <!-- Breakdown Table -->
            <div style="overflow-x:auto; background:${cardBg}; border:1px solid ${borderCol}; border-radius:8px;">
                <table class="q-table" style="margin:0;">
                    <thead>
                        <tr>
                            <th>${meta.colTitle}</th>
                            <th style="min-width:145px;">Distribución y % Avance</th>
                            ${statusColDefs.map((col) => `<th style="text-align:right; color:${col.color};">${col.label} (${unit})</th>`).join('')}
                            <th style="text-align:right;">Total (${unit})</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rowsHtml}
                    </tbody>
                </table>
            </div>
        </div>
    `;

    return { html, groups };
}
