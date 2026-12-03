// ============================================================================
// STATUS CHARTS MODULE & NORA AI SPLIT-MODE CONTROLLER
// Radial charts, breakdown table, metrics toggle, and split view
// ============================================================================

export let currentChartMetric: 'count' | 'area' | 'volume' | 'length' = 'count';

function getAllElements(): any[] {
  if (typeof (window as any).__noraExtractAllElements === 'function') {
    return (window as any).__noraExtractAllElements();
  }
  return [];
}

export function getElementIntegratedName(f: any): string {
  let b = f.nombreIntegrado && f.nombreIntegrado !== 'SIN NOMBRE INTEGRADO' && f.nombreIntegrado.trim() !== '' ? f.nombreIntegrado.trim() : '';
  if (!b && f.name) {
    const parts = f.name.split(':');
    if (parts.length >= 3 && /^\d+$/.test(parts[parts.length - 1].trim())) {
      b = parts[parts.length - 2].trim();
    } else if (parts.length === 2 && /^\d+$/.test(parts[1].trim())) {
      b = parts[0].trim();
    } else {
      b = f.name.trim();
    }
  }
  return b || f.name || '(Sin Nombre)';
}

function getThemePalette() {
  const isDark = document.body.classList.contains('dark-mode');
  return isDark ? {
    isDark: true,
    bg: '#0b0f19',
    cardBg: '#111827',
    border: '#1f2937',
    petalBg: '#1e293b',
    petalStroke: '#334155',
    centerBg: '#111827',
    centerStroke: '#374151',
    textColor: '#f8fafc',
    subTextColor: '#94a3b8',
    labelColor: '#f8fafc',
    subLabelColor: '#cbd5e1',
    metricActiveBg: '#3b82f6',
    metricActiveText: '#ffffff',
    metricInactiveBg: '#1e293b',
    metricInactiveText: '#94a3b8',
    metricInactiveBorder: '#374151'
  } : {
    isDark: false,
    bg: '#f8fafc',
    cardBg: '#ffffff',
    border: '#e2e8f0',
    petalBg: '#f1f5f9',
    petalStroke: '#cbd5e1',
    centerBg: '#ffffff',
    centerStroke: '#e2e8f0',
    textColor: '#0f172a',
    subTextColor: '#64748b',
    labelColor: '#0f172a',
    subLabelColor: '#475569',
    metricActiveBg: '#3b82f6',
    metricActiveText: '#ffffff',
    metricInactiveBg: '#ffffff',
    metricInactiveText: '#475569',
    metricInactiveBorder: '#cbd5e1'
  };
}

function annularSector(cx: number, cy: number, r1: number, r2: number, a1: number, a2: number) {
  const polar = (r: number, a: number) => ({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  const p1 = polar(r1, a1);
  const p2 = polar(r2, a1);
  const p3 = polar(r2, a2);
  const p4 = polar(r1, a2);
  const lg = (a2 - a1) > Math.PI ? 1 : 0;
  return 'M ' + p2.x.toFixed(2) + ' ' + p2.y.toFixed(2) + ' ' +
         'A ' + r2 + ' ' + r2 + ' 0 ' + lg + ' 1 ' + p3.x.toFixed(2) + ' ' + p3.y.toFixed(2) + ' ' +
         'L ' + p4.x.toFixed(2) + ' ' + p4.y.toFixed(2) + ' ' +
         'A ' + r1 + ' ' + r1 + ' 0 ' + lg + ' 0 ' + p1.x.toFixed(2) + ' ' + p1.y.toFixed(2) + ' ' +
         'Z';
}

function getIsolatedCategoryName(): string | null {
  const sel = document.getElementById('s-filter-class') as HTMLSelectElement | null;
  if (sel && sel.value && sel.value !== 'Todos' && sel.value.trim() !== '') {
    return sel.value.trim();
  }
  const selClasses = (window as any).__noraSelectedClassifications;
  if (selClasses instanceof Set && selClasses.size === 1) {
    return Array.from(selClasses)[0] as string;
  }
  const selCats = (window as any).__noraSelectedCategories;
  if (selCats instanceof Set && selCats.size === 1) {
    return Array.from(selCats)[0] as string;
  }
  return null;
}

function getItemStatus(item: any, dateFilter: string | null = null): string {
  if (!item) return 'NINGUNO';
  try {
    if ((window as any).noraStatusAPI?.getStatus) {
      return (window as any).noraStatusAPI.getStatus(item, dateFilter);
    }
  } catch (e) {}

  if (item.properties && typeof item.properties === 'object') {
    const raw = item.properties['4D_EJECUTADO'] ?? item.properties['EJECUTADO'];
    if (raw !== undefined) {
      const v = String(raw).toLowerCase().trim();
      if (v === 'true' || v === '1' || v === 'aprobado' || v === 'cerrado') return 'APROBADO';
    }
  }
  if (item['4D_EJECUTADO'] !== undefined || item.EJECUTADO !== undefined) {
    const raw = item['4D_EJECUTADO'] ?? item.EJECUTADO;
    const v = String(raw).toLowerCase().trim();
    if (v === 'true' || v === '1' || v === 'aprobado' || v === 'cerrado') return 'APROBADO';
  }
  if (item.status && typeof item.status === 'string' && item.status.trim() !== '') {
    return item.status.trim().toUpperCase();
  }
  return 'NINGUNO';
}

export function renderStatusCharts(st?: any[], metric: 'count' | 'area' | 'volume' | 'length' = currentChartMetric) {
  if (!isAvanceActive()) {
    closeStatusCharts();
    return;
  }
  currentChartMetric = metric;
  const container = document.getElementById('status-charts-container');
  if (!container) return;

  const elements = st || getAllElements();

  if (!elements || elements.length === 0) {
    container.innerHTML = '<div style="padding: 30px; text-align: center; color: #94a3b8; font-style: italic;">No hay elementos para graficar. Carga un modelo IFC.</div>';
    return;
  }

  const th = getThemePalette();
  const isolatedCat = getIsolatedCategoryName();
  const isSingleCategoryIsolated = Boolean(isolatedCat);

  const getMetricVal = (item: any) => {
    if (metric === 'area') return Number(item.area || 0) || 0;
    if (metric === 'volume') return Number(item.volume || 0) || 0;
    if (metric === 'length') return Number(item.length || 0) || 0;
    return 1;
  };

  const formatVal = (v: number) => {
    if (metric === 'area') return (Math.round(v * 100) / 100).toLocaleString() + ' m²';
    if (metric === 'volume') return (Math.round(v * 1000) / 1000).toLocaleString() + ' m³';
    if (metric === 'length') return (Math.round(v * 100) / 100).toLocaleString() + ' m';
    return (Math.abs(v - Math.round(v)) > 0.01 ? (Math.round(v * 100) / 100).toLocaleString() : Math.round(v).toLocaleString()) + ' elem';
  };

  let itemsToChart = elements;
  if (isSingleCategoryIsolated && isolatedCat) {
    const target = isolatedCat.toLowerCase().trim();
    itemsToChart = elements.filter((item: any) => {
      const cls = (item.classification || '').toLowerCase().trim();
      const cat = (item.category || '').toLowerCase().trim();
      return cls === target || cat === target || (cls !== '' && target.includes(cls)) || (cat !== '' && target.includes(cat));
    });
    if (itemsToChart.length === 0) {
      itemsToChart = elements.filter((item: any) => {
        const nm = (item.name || '').toLowerCase().trim();
        return nm.includes(target);
      });
    }
  } else {
    const selClasses = (window as any).__noraSelectedClassifications;
    const selCats = (window as any).__noraSelectedCategories;
    if (selClasses instanceof Set && selClasses.size > 0) {
      itemsToChart = elements.filter((item: any) => {
        const cls = (item.classification || '').trim();
        return selClasses.has(cls);
      });
    } else if (selCats instanceof Set && selCats.size > 0) {
      itemsToChart = elements.filter((item: any) => {
        const cat = (item.category || '').trim();
        const nm = (item.name || '').trim();
        return selCats.has(cat) || selCats.has(nm);
      });
    }
  }

  const getSliceMetricVal = (sl: any) => {
    if (metric === 'area') return Number(sl.area || 0) || 0;
    if (metric === 'volume') return Number(sl.volume || 0) || 0;
    if (metric === 'length') return Number(sl.length || 0) || 0;
    return Number(sl.fraction || 0) || 0;
  };

  const getItemSlices = (item: any): Array<{ status: string; fraction: number; area: number; volume: number; length: number }> => {
    try {
      const api = (window as any).noraStatusAPI;
      if (api && typeof api.getElementStatusBreakdown === 'function') {
        const slices = api.getElementStatusBreakdown(item);
        if (Array.isArray(slices) && slices.length > 0) return slices;
      }
    } catch { /* fallback below */ }
    return [{
      status: getItemStatus(item),
      fraction: 1,
      area: Number(item.area || 0) || 0,
      volume: Number(item.volume || 0) || 0,
      length: Number(item.length || 0) || 0
    }];
  };

  const groups: Record<string, any> = {};
  let totalGeneralMetric = 0;
  let totalApprovedMetrics = 0;

  itemsToChart.forEach((item: any) => {
    const grpName = isSingleCategoryIsolated ? getElementIntegratedName(item) : (item.classification || 'SIN CLASIFICAR');
    if (!groups[grpName]) {
      groups[grpName] = {
        name: grpName,
        total: 0,
        count: 0,
        APROBADO: 0,
        CERRADO: 0,
        'EN PROGRESO': 0,
        'PARA INSPECCIÓN': 0,
        RECHAZADO: 0,
        NINGUNO: 0
      };
    }
    const val = getMetricVal(item);
    groups[grpName].total += val;
    groups[grpName].count += 1;
    totalGeneralMetric += val;

    const slices = getItemSlices(item);
    slices.forEach((sl) => {
      const slVal = getSliceMetricVal(sl);
      const stStatus = sl.status || 'NINGUNO';
      if (groups[grpName][stStatus] !== undefined) {
        groups[grpName][stStatus] += slVal;
      } else {
        groups[grpName].NINGUNO += slVal;
      }
      if (stStatus === 'APROBADO' || stStatus === 'CERRADO') {
        totalApprovedMetrics += slVal;
      }
    });
  });

  const list = Object.values(groups).sort((a: any, b: any) => b.total - a.total);
  const N = list.length;

  const globalPct = totalGeneralMetric > 0 ? Math.round((totalApprovedMetrics / totalGeneralMetric) * 100) : 0;

  // Chart dimensions
  const svgW = 440;
  const svgH = 440;
  const cx = svgW / 2;
  const cy = svgH / 2;
  const rCenter = 65;
  const maxPetalR = 195;

  const statusSeries: Array<{ key: string; label: string; color: string }> = [
    { key: 'APROBADO', label: 'Aprobado', color: '#10b981' },
    { key: 'CERRADO', label: 'Cerrado', color: '#15803d' },
    { key: 'PARA INSPECCIÓN', label: 'Inspección', color: '#2563eb' },
    { key: 'EN PROGRESO', label: 'En Progreso', color: '#f59e0b' },
    { key: 'RECHAZADO', label: 'Rechazado', color: '#ef4444' }
  ];

  const globalByStatus: Record<string, number> = {
    APROBADO: 0,
    CERRADO: 0,
    'PARA INSPECCIÓN': 0,
    'EN PROGRESO': 0,
    RECHAZADO: 0,
    NINGUNO: 0
  };
  list.forEach((grp: any) => {
    Object.keys(globalByStatus).forEach((k) => {
      globalByStatus[k] += Number(grp[k] || 0);
    });
  });

  let petalsSvg = '';
  if (N > 0) {
    const angleStep = (2 * Math.PI) / N;
    const gap = N > 1 ? 0.04 : 0;

    list.forEach((grp: any, idx: number) => {
      const a1 = idx * angleStep + gap / 2 - Math.PI / 2;
      const a2 = (idx + 1) * angleStep - gap / 2 - Math.PI / 2;
      const aMid = (a1 + a2) / 2;

      const approved = (grp.APROBADO || 0) + (grp.CERRADO || 0);
      const pctApproved = grp.total > 0 ? Math.round((approved / grp.total) * 100) : 0;

      const dBackground = annularSector(cx, cy, rCenter, maxPetalR, a1, a2);

      // Stacked concentric rings for all non-NINGUNO statuses
      let stackedPathsSvg = '';
      let curR = rCenter;
      const ringSpan = maxPetalR - rCenter;
      statusSeries.forEach((s) => {
        const val = Number(grp[s.key] || 0);
        if (val > 0 && grp.total > 0) {
          const frac = Math.min(1, val / grp.total);
          const nextR = Math.min(maxPetalR, curR + ringSpan * frac);
          if (nextR - curR > 0.35) {
            const dSeg = annularSector(cx, cy, curR, nextR, a1, a2);
            stackedPathsSvg += `<path d="${dSeg}" fill="${s.color}" opacity="0.93" />`;
          }
          curR = nextR;
        }
      });

      const rLabel = rCenter + (maxPetalR - rCenter) * 0.55;
      const lx = cx + rLabel * Math.cos(aMid);
      const ly = cy + rLabel * Math.sin(aMid);

      const cleanName = grp.name.length > 16 ? grp.name.substring(0, 14) + '…' : grp.name;
      const tooltipText = `${grp.name}: Aprobado ${formatVal(grp.APROBADO || 0)} | Cerrado ${formatVal(grp.CERRADO || 0)} | Inspección ${formatVal(grp['PARA INSPECCIÓN'] || 0)} | En Progreso ${formatVal(grp['EN PROGRESO'] || 0)} | Rechazado ${formatVal(grp.RECHAZADO || 0)} | Ninguno ${formatVal(grp.NINGUNO || 0)}`;

      petalsSvg += `
        <g class="status-petal-item" data-group="${encodeURIComponent(grp.name)}" style="cursor: pointer; transition: transform 0.2s;">
          <title>${tooltipText}</title>
          <path d="${dBackground}" fill="${th.petalBg}" stroke="${th.petalStroke}" stroke-width="1" opacity="0.9" />
          ${stackedPathsSvg}
          <g transform="translate(${lx.toFixed(2)}, ${ly.toFixed(2)})">
            <text text-anchor="middle" y="-2" font-size="${N > 12 ? '11' : '13'}" font-weight="900" fill="${th.labelColor}" style="${th.isDark ? 'filter: drop-shadow(0 1px 3px rgba(0,0,0,0.9));' : 'filter: drop-shadow(0 1px 2px rgba(255,255,255,0.9));'} font-family: system-ui, sans-serif;">${pctApproved}%</text>
            <text text-anchor="middle" y="${N > 12 ? '9' : '11'}" font-size="${N > 12 ? '8' : '9'}" font-weight="700" fill="${th.subLabelColor}" style="${th.isDark ? 'filter: drop-shadow(0 1px 3px rgba(0,0,0,0.9));' : 'filter: drop-shadow(0 1px 2px rgba(255,255,255,0.9));'} font-family: system-ui, sans-serif; text-transform: uppercase; letter-spacing: 0.5px;">${cleanName}</text>
          </g>
        </g>
      `;
    });
  }

  const centerCircleSvg = `
    <circle cx="${cx}" cy="${cy}" r="${rCenter}" fill="${th.centerBg}" stroke="${th.centerStroke}" stroke-width="2" style="filter: drop-shadow(0 4px 12px rgba(0,0,0,0.15));" />
    <text x="${cx}" y="${cy - 8}" text-anchor="middle" font-size="22" font-weight="900" fill="#10b981" font-family: system-ui, sans-serif;">${globalPct}%</text>
    <text x="${cx}" y="${cy + 8}" text-anchor="middle" font-size="9" font-weight="800" fill="${th.textColor}" font-family: system-ui, sans-serif; letter-spacing: 0.5px;">APROBADO</text>
    <text x="${cx}" y="${cy + 22}" text-anchor="middle" font-size="8" font-weight="600" fill="${th.subTextColor}" font-family: system-ui, sans-serif;">${formatVal(totalApprovedMetrics)}</text>
  `;

  let metricPills = `
    <div style="display: flex; gap: 4px; background: ${th.isDark ? '#1f2937' : '#f1f5f9'}; padding: 3px; border-radius: 8px; margin-bottom: 12px; width: fit-content; align-self: center;">
      <button type="button" class="chart-metric-btn" data-metric="count" style="padding: 4px 10px; font-size: 10px; font-weight: 700; border-radius: 6px; border: none; cursor: pointer; background: ${metric === 'count' ? th.metricActiveBg : 'transparent'}; color: ${metric === 'count' ? th.metricActiveText : th.subTextColor};">Elementos</button>
      <button type="button" class="chart-metric-btn" data-metric="area" style="padding: 4px 10px; font-size: 10px; font-weight: 700; border-radius: 6px; border: none; cursor: pointer; background: ${metric === 'area' ? th.metricActiveBg : 'transparent'}; color: ${metric === 'area' ? th.metricActiveText : th.subTextColor};">Área</button>
      <button type="button" class="chart-metric-btn" data-metric="volume" style="padding: 4px 10px; font-size: 10px; font-weight: 700; border-radius: 6px; border: none; cursor: pointer; background: ${metric === 'volume' ? th.metricActiveBg : 'transparent'}; color: ${metric === 'volume' ? th.metricActiveText : th.subTextColor};">Volumen</button>
      <button type="button" class="chart-metric-btn" data-metric="length" style="padding: 4px 10px; font-size: 10px; font-weight: 700; border-radius: 6px; border: none; cursor: pointer; background: ${metric === 'length' ? th.metricActiveBg : 'transparent'}; color: ${metric === 'length' ? th.metricActiveText : th.subTextColor};">Longitud</button>
    </div>
  `;

  let isolationBanner = '';
  if (isSingleCategoryIsolated) {
    isolationBanner = `
      <div style="display: flex; align-items: center; justify-content: space-between; background: rgba(59,130,246,0.12); border: 1px solid rgba(59,130,246,0.3); border-radius: 8px; padding: 6px 12px; margin-bottom: 10px;">
        <div style="font-size: 11px; font-weight: 700; color: #3b82f6;">
          <i class="fa-solid fa-filter" style="margin-right: 5px;"></i> Detalle: ${isolatedCat}
        </div>
        <button type="button" id="chart-btn-reset-isolation" style="background: #3b82f6; color: white; border: none; border-radius: 4px; padding: 3px 8px; font-size: 10px; font-weight: 800; cursor: pointer;">Ver Todo</button>
      </div>
    `;
  }

  let tableRows = '';
  list.forEach((grp: any) => {
    const approved = (grp.APROBADO || 0) + (grp.CERRADO || 0);
    const pct = grp.total > 0 ? Math.round((approved / grp.total) * 100) : 0;

    const segBars = statusSeries.map((s) => {
      const val = Number(grp[s.key] || 0);
      const wPct = grp.total > 0 ? (val / grp.total) * 100 : 0;
      return wPct > 0 ? `<div style="width: ${wPct.toFixed(2)}%; height: 100%; background: ${s.color};" title="${s.label}: ${formatVal(val)}"></div>` : '';
    }).join('');

    tableRows += `
      <tr class="status-chart-row" data-group="${encodeURIComponent(grp.name)}" style="cursor: pointer; border-bottom: 1px solid ${th.border}; font-size: 11px;">
        <td style="padding: 8px 6px; font-weight: 700; color: ${th.textColor}; max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${grp.name}</td>
        <td style="padding: 8px 4px; text-align: right; color: ${th.subTextColor};">${formatVal(grp.total)}</td>
        <td style="padding: 8px 4px; text-align: center;">
          <div style="display: flex; align-items: center; gap: 4px;">
            <div style="flex: 1; height: 6px; background: ${th.isDark ? '#374151' : '#e2e8f0'}; border-radius: 3px; overflow: hidden; display: flex;">
              ${segBars}
            </div>
            <span style="font-weight: 800; color: #10b981; font-size: 10px; width: 28px;">${pct}%</span>
          </div>
        </td>
      </tr>
    `;
  });

  const statusLegendItems = [
    ...statusSeries,
    { key: 'NINGUNO', label: 'Ninguno', color: th.isDark ? '#475569' : '#cbd5e1' }
  ];
  const legendHtml = `
    <div style="display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 10px; margin-top: 8px; padding: 6px 8px; background: ${th.cardBg}; border: 1px solid ${th.border}; border-radius: 8px; font-size: 10px;">
      ${statusLegendItems.map((s) => {
        const v = globalByStatus[s.key] || 0;
        const p = totalGeneralMetric > 0 ? Math.round((v / totalGeneralMetric) * 100) : 0;
        return `
          <span style="display: inline-flex; align-items: center; gap: 4px; color: ${th.subTextColor};" title="${s.label}: ${formatVal(v)}">
            <span style="width: 8px; height: 8px; border-radius: 2px; background: ${s.color}; flex-shrink: 0;"></span>
            <span style="font-weight: 700; color: ${th.textColor};">${s.label}</span>
            <span style="font-family: monospace;">${p}%</span>
          </span>
        `;
      }).join('')}
    </div>
  `;

  const breakdownTable = `
    <div style="margin-top: 14px; background: ${th.cardBg}; border: 1px solid ${th.border}; border-radius: 10px; overflow: hidden;">
      <div style="padding: 8px 12px; background: ${th.isDark ? '#1f2937' : '#f8fafc'}; font-size: 11px; font-weight: 800; color: ${th.textColor}; border-bottom: 1px solid ${th.border};">
        Desglose por ${isSingleCategoryIsolated ? 'Tipo / Familia' : 'Clasificación'}
      </div>
      <table style="width: 100%; border-collapse: collapse;">
        <tbody>
          ${tableRows}
        </tbody>
      </table>
    </div>
  `;

  container.innerHTML = `
    <div style="display: flex; flex-direction: column; width: 100%; box-sizing: border-box;">
      ${isolationBanner}
      ${metricPills}
      <div style="width: 100%; display: flex; justify-content: center; align-items: center; position: relative;">
        <svg viewBox="0 0 ${svgW} ${svgH}" style="width: 100%; max-width: 360px; height: auto; display: block;">
          <defs>
            <linearGradient id="statusGreenGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#10b981" />
              <stop offset="100%" stop-color="#059669" />
            </linearGradient>
          </defs>
          ${petalsSvg}
          ${centerCircleSvg}
        </svg>
      </div>
      ${legendHtml}
      ${breakdownTable}
    </div>
  `;

  // Attach metric button events
  container.querySelectorAll('.chart-metric-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const m = (e.currentTarget as HTMLElement).getAttribute('data-metric') as any;
      if (m) renderStatusCharts(elements, m);
    });
  });

  // Reset isolation button
  container.querySelector('#chart-btn-reset-isolation')?.addEventListener('click', () => {
    const sel = document.getElementById('s-filter-class') as HTMLSelectElement | null;
    if (sel && sel.value !== 'Todos') {
      sel.value = 'Todos';
      sel.dispatchEvent(new Event('change'));
    }
    if (typeof (window as any).__noraResetClassificationFilters === 'function') {
      (window as any).__noraResetClassificationFilters();
    } else {
      const selClasses = (window as any).__noraSelectedClassifications;
      if (selClasses instanceof Set) selClasses.clear();
      const selCats = (window as any).__noraSelectedCategories;
      if (selCats instanceof Set) selCats.clear();
      window.dispatchEvent(new CustomEvent('classificationFilterChanged'));
    }
    renderStatusCharts(elements);
    if (typeof (window as any).refreshStatusUI === 'function') (window as any).refreshStatusUI();
  });

  // Click on petal or breakdown row
  const handleGroupClick = (groupName: string) => {
    if (!isSingleCategoryIsolated) {
      const sel = document.getElementById('s-filter-class') as HTMLSelectElement | null;
      if (sel) {
        sel.value = groupName;
        sel.dispatchEvent(new Event('change'));
      }
      renderStatusCharts(elements);
      if (typeof (window as any).refreshStatusUI === 'function') (window as any).refreshStatusUI();
      (window as any).__noraActiveAIContext = { focusedCategory: groupName };
    } else {
      const matched = itemsToChart.filter((i: any) => getElementIntegratedName(i) === groupName);
      if (matched.length > 0) {
        const viewer = (window as any).__noraHighlighter;
        if (viewer && typeof viewer.highlightByID === 'function') {
          const map: Record<string, number[]> = {};
          matched.forEach((i: any) => {
            const mId = i.modelUUID || 'default';
            if (!map[mId]) map[mId] = [];
            map[mId].push(Number(i.expressID || i.id));
          });
          viewer.highlightByID('select', map, true, true);
        }
      }
    }
  };

  container.querySelectorAll('.status-petal-item').forEach(el => {
    el.addEventListener('click', e => {
      const name = decodeURIComponent((e.currentTarget as HTMLElement).getAttribute('data-group') || '');
      if (name) handleGroupClick(name);
    });
  });

  container.querySelectorAll('.status-chart-row').forEach(el => {
    el.addEventListener('click', e => {
      const name = decodeURIComponent((e.currentTarget as HTMLElement).getAttribute('data-group') || '');
      if (name) handleGroupClick(name);
    });
  });
}

function initSplitDividerEvents() {
  const divider = document.getElementById('panel-split-divider');
  if (!divider || (divider as any).__bound) return;
  (divider as any).__bound = true;

  let isDragging = false;
  divider.addEventListener('mousedown', (e) => {
    isDragging = true;
    document.body.style.cursor = 'ns-resize';
    e.preventDefault();
  });

  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const panel = document.getElementById('properties-panel');
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    const relY = e.clientY - rect.top - 48;
    const ratio = Math.max(0.2, Math.min(0.8, relY / (rect.height - 48)));
    const pct = Math.round(ratio * 100);
    panel.style.setProperty('--split-top-ratio', pct + '%');
  });

  document.addEventListener('mouseup', () => {
    if (isDragging) {
      isDragging = false;
      document.body.style.cursor = 'default';
    }
  });
}

export function isAvanceActive(): boolean {
  const sPanel = document.getElementById('status-panel');
  const sToggle = document.getElementById('status-toggle');
  return Boolean(sPanel && !sPanel.classList.contains('closed')) || Boolean(sToggle && sToggle.classList.contains('active'));
}

export function openStatusCharts(st?: any[]) {
  if (!isAvanceActive()) {
    closeStatusCharts();
    return;
  }
  const gTab = document.getElementById('right-tab-graficos');
  const sTab = document.getElementById('right-tab-split-ia');
  const gCont = document.getElementById('status-charts-container');
  const pPan = document.getElementById('properties-panel');
  const pProps = document.getElementById('right-tab-properties');
  const pNora = document.getElementById('right-tab-nora');
  const pCont = document.getElementById('properties-content');
  const nCont = document.getElementById('nora-ai-container');
  const divider = document.getElementById('panel-split-divider');

  initSplitDividerEvents();

  if (pPan) {
    pPan.classList.remove('closed');
    pPan.classList.remove('split-mode');
    const desiredW = Math.min(540, Math.floor(window.innerWidth * 0.48));
    pPan.style.width = desiredW + 'px';
    document.documentElement.style.setProperty('--properties-width', desiredW + 'px');
  }

  if (gTab) {
    gTab.style.display = 'inline-flex';
    gTab.classList.add('active');
  }
  if (sTab) {
    sTab.style.display = 'inline-flex';
    sTab.classList.remove('active');
  }
  if (pProps) pProps.classList.remove('active');
  if (pNora) pNora.classList.remove('active');

  if (pCont) pCont.style.display = 'none';
  if (nCont) nCont.style.display = 'none';
  if (divider) divider.style.display = 'none';
  if (gCont) {
    gCont.style.display = 'flex';
    gCont.style.height = 'calc(100% - 48px)';
  }

  renderStatusCharts(st || getAllElements());
}

export function closeStatusCharts() {
  const gTab = document.getElementById('right-tab-graficos');
  const sTab = document.getElementById('right-tab-split-ia');
  const gCont = document.getElementById('status-charts-container');
  const pPan = document.getElementById('properties-panel');
  const pProps = document.getElementById('right-tab-properties');
  const pNora = document.getElementById('right-tab-nora');
  const pCont = document.getElementById('properties-content');
  const nCont = document.getElementById('nora-ai-container');
  const divider = document.getElementById('panel-split-divider');

  if (pPan) {
    pPan.classList.remove('split-mode');
    pPan.style.width = '340px';
    document.documentElement.style.setProperty('--properties-width', '340px');
  }
  if (gCont) gCont.style.display = 'none';
  if (divider) divider.style.display = 'none';
  if (gTab) {
    gTab.classList.remove('active', 'active-lower');
    gTab.style.display = 'none';
  }
  if (sTab) {
    sTab.classList.remove('active');
    sTab.style.display = 'none';
  }

  if (pNora && pNora.classList.contains('active')) {
    if (nCont) nCont.style.display = 'flex';
    if (pCont) pCont.style.display = 'none';
  } else {
    if (pProps) pProps.classList.add('active');
    if (pCont) pCont.style.display = 'flex';
    if (nCont) nCont.style.display = 'none';
  }
}

function setupSplitTabListeners() {
  const tabProp = document.getElementById('right-tab-properties');
  const tabNora = document.getElementById('right-tab-nora');
  const tabGraf = document.getElementById('right-tab-graficos');
  const tabSplit = document.getElementById('right-tab-split-ia');
  const panel = document.getElementById('properties-panel');

  if (tabSplit) {
    tabSplit.addEventListener('click', (e) => {
      e.preventDefault();
      if (!isAvanceActive()) {
        closeStatusCharts();
        return;
      }
      if ((window as any).activateSplitAIWithCharts) {
        (window as any).activateSplitAIWithCharts();
      }
    });
  }

  if (tabProp) {
    tabProp.addEventListener('click', (e) => {
      if (panel && panel.classList.contains('split-mode')) {
        e.preventDefault();
        if ((window as any).activateSplitPropsWithCharts) {
          (window as any).activateSplitPropsWithCharts();
        }
      } else {
        const gCont = document.getElementById('status-charts-container');
        const divider = document.getElementById('panel-split-divider');
        const sTab = document.getElementById('right-tab-split-ia');
        const gTab = document.getElementById('right-tab-graficos');
        if (gCont) gCont.style.display = 'none';
        if (divider) divider.style.display = 'none';
        if (sTab) sTab.classList.remove('active');
        if (gTab) gTab.classList.remove('active');
      }
    });
  }

  if (tabNora) {
    tabNora.addEventListener('click', (e) => {
      if (panel && panel.classList.contains('split-mode')) {
        e.preventDefault();
        if ((window as any).activateSplitAIWithCharts) {
          (window as any).activateSplitAIWithCharts();
        }
      } else {
        const gCont = document.getElementById('status-charts-container');
        const divider = document.getElementById('panel-split-divider');
        const sTab = document.getElementById('right-tab-split-ia');
        const gTab = document.getElementById('right-tab-graficos');
        if (gCont) gCont.style.display = 'none';
        if (divider) divider.style.display = 'none';
        if (sTab) sTab.classList.remove('active');
        if (gTab) gTab.classList.remove('active');
      }
    });
  }

  if (tabGraf) {
    tabGraf.addEventListener('click', (e) => {
      e.preventDefault();
      if (!isAvanceActive()) {
        closeStatusCharts();
        return;
      }
      openStatusCharts(getAllElements());
    });
  }
}

setTimeout(() => {
  initSplitDividerEvents();
  setupSplitTabListeners();
  if (!isAvanceActive()) {
    closeStatusCharts();
  }
}, 200);

(window as any).openStatusCharts = openStatusCharts;
(window as any).closeStatusCharts = closeStatusCharts;
(window as any).renderStatusCharts = renderStatusCharts;
(window as any).refreshStatusCharts = () => {
  if (isAvanceActive()) renderStatusCharts(getAllElements());
  else closeStatusCharts();
};

window.addEventListener('classificationFilterChanged', () => {
  if (!isAvanceActive()) return;
  const gCont = document.getElementById('status-charts-container');
  if (gCont && (gCont.style.display === 'flex' || gCont.style.display === 'block' || gCont.offsetHeight > 0)) {
    renderStatusCharts(getAllElements());
  }
});
