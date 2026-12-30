
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Analytics } from '@vercel/analytics/react';
import type { MapTheme, OutputFormat, RegionMode, Workflow, GeoJSONFeature, GeoJSONFeatureCollection } from './types';
import { ensureShpWrite, ensureTerraformerWKT, ensureToKml } from './services/scriptLoader';
import { saveLocalProject, publishProject, getProjectsMetadata, getProjectContent, updateProjectName, deleteProject, ProjectMetadata } from './services/storage';

declare const L: any;
declare const turf: any;

// --- CONSTANTS ---

// Updated Theme Colors - Dark Grey & Yellow
const THEME = {
  primary: '#F3C648', // Yellow
  primaryHover: '#d2a93c',
  primaryText: '#111111', // Black text on yellow
  bgDark: '#1a1a1a',      // Main background (was #0c0f14)
  panelBg: '#262626',     // Requested Dark Grey (was #121722)
  border: '#404040',      // Neutral Grey Border (was #1f2633)
  inputBg: '#121212',     // Very dark for inputs
  elementBg: '#1f1f1f',   // Slightly lighter for elements
  textMain: '#e6e9ef',
  textMuted: '#aab0bb'
};

const SEVERITY_ORDER = [
  'Severe Braking',
  'Very Hard Braking',
  'Hard Braking',
  'Hard Acceleration',
  'Very Hard Acceleration',
  'Severe Acceleration'
];

const COLOR_RAMPS = [
  { 
    name: 'Default (Red-Orange-Red)', 
    colors: ['#8B0000', '#dc3545', '#fd7e14', '#fd7e14', '#dc3545', '#8B0000'] 
  },
  { 
    name: 'Diverging (Red to Blue)', 
    colors: ['#a8281e', '#f07062', '#fbb1a8', '#c7cfd9', '#8ec4e6', '#00619b'] 
  },
  { 
    name: 'Heat (Yellow to Blue)', 
    colors: ['#beac2d', '#e8d966', '#f5e998', '#cce6e2', '#8ec7de', '#00619b'] 
  },
  { 
    name: 'Spectral (Green to Purple)', 
    colors: ['#288835', '#6bc878', '#b0e6b8', '#c9a8d1', '#b983c3', '#73377e'] 
  }
];

// Extended type for parsed data
interface HbaEvent extends Record<string, any> {
  id: string;
  severity: string;
  date: string;
  timestamp: number;
  startCoords: string;
  startHeading?: string;
  endCoords?: string;
  endHeading?: string;
  startSpeed: number;
  endSpeed: number;
  turningMotion?: string;
  
  // Parsed Geometries
  startLat: number;
  startLng: number;
  startHeadingVal: number;
  
  endLat: number;
  endLng: number;
  endHeadingVal: number;
}

type TimelineMode = 'quarterly' | 'monthly' | 'weekly' | 'dayOfWeek' | 'hourOfDay';
type VisMode = 'points' | 'heatmap';
type PointDisplayMode = 'start' | 'end';
type BottomPanelTab = 'timeline' | 'speeds';
type AppMode = 'landing' | 'get' | 'explore';

// --- HELPER COMPONENTS ---

const Header: React.FC = () => (
  <header className="h-14 flex items-center px-4 gap-4 shrink-0 z-50 transition-colors" style={{ backgroundColor: THEME.panelBg, borderBottom: `1px solid ${THEME.border}` }}>
       <div className="flex items-center gap-3">
           {/* Logo Area */}
           <div className="flex items-center">
                <img 
                    src="/logo.png" 
                    alt="InSight" 
                    className="h-8 w-auto object-contain" 
                    onError={(e) => { 
                        // Fallback if image fails, just show text for safety, but primary design is Image Only
                        e.currentTarget.style.display='none'; 
                        const parent = e.currentTarget.parentElement;
                        if(parent) {
                             parent.innerHTML = `<span class="font-bold text-xl text-[#F3C648] tracking-tight">InSight</span>`;
                        }
                    }} 
                />
           </div>
           
           <div className="h-5 w-px bg-[#404040]"></div>
           <span className="font-semibold text-lg text-[#e6e9ef] tracking-wide">Hard Braking + Acceleration</span>
       </div>
  </header>
);

const isSameDay = (d1: Date, d2: Date) => d1.getDate() === d2.getDate() && d1.getMonth() === d2.getMonth() && d1.getFullYear() === d2.getFullYear();

const RangeSlider: React.FC<{
    label: string;
    min: number;
    max: number;
    step: number;
    value: [number, number];
    onChange: (val: [number, number]) => void;
}> = ({ label, min, max, step, value, onChange }) => {
    const trackRef = useRef<HTMLDivElement>(null);
    const [isDragging, setIsDragging] = useState<'min' | 'max' | null>(null);

    const getPercent = (v: number) => ((v - min) / (max - min)) * 100;
    const minPercent = getPercent(value[0]);
    const maxPercent = getPercent(value[1]);

    useEffect(() => {
        const handleMouseMove = (e: MouseEvent) => {
            if (!isDragging || !trackRef.current) return;
            const rect = trackRef.current.getBoundingClientRect();
            const dx = e.clientX - rect.left;
            let percent = (dx / rect.width) * 100;
            percent = Math.max(0, Math.min(100, percent));
            
            let rawVal = (percent / 100) * (max - min) + min;
            let val = Math.round(rawVal / step) * step;
            val = Math.max(min, Math.min(max, val));

            if (isDragging === 'min') {
                if (val > value[1]) val = value[1];
                if (val !== value[0]) onChange([val, value[1]]);
            } else {
                if (val < value[0]) val = value[0];
                if (val !== value[1]) onChange([value[0], val]);
            }
        };

        const handleMouseUp = () => {
            setIsDragging(null);
        };

        if (isDragging) {
            window.addEventListener('mousemove', handleMouseMove);
            window.addEventListener('mouseup', handleMouseUp);
        }
        return () => {
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
        };
    }, [isDragging, value, min, max, step, onChange]);

    return (
        <div className="mb-5 px-4 select-none">
            <div className="flex justify-between text-xs mb-5 text-[#aab0bb]">
                <span>{label}</span>
            </div>
            <div className="relative h-4 w-full flex items-center" ref={trackRef}>
                <div className="absolute right-[100%] mr-2 text-[10px] text-[#aab0bb] font-mono">{min}</div>
                <div className="absolute left-[100%] ml-2 text-[10px] text-[#aab0bb] font-mono">{max}</div>
                <div className="absolute left-0 right-0 h-1 rounded" style={{ backgroundColor: THEME.border }}></div>
                <div 
                    className="absolute h-1 rounded"
                    style={{ left: `${minPercent}%`, width: `${maxPercent - minPercent}%`, backgroundColor: THEME.primary }}
                ></div>
                <div 
                    className="absolute w-4 h-4 bg-white rounded-full border-2 -translate-x-1/2 cursor-grab active:cursor-grabbing z-10 hover:scale-110 transition-transform shadow-lg"
                    style={{ left: `${minPercent}%`, borderColor: THEME.primary }}
                    onMouseDown={() => setIsDragging('min')}
                >
                    <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 text-[10px] font-bold text-[#e6e9ef] whitespace-nowrap px-1 py-0.5 rounded border" style={{ backgroundColor: THEME.border, borderColor: '#555' }}>
                        {value[0]}
                    </div>
                </div>
                <div 
                    className="absolute w-4 h-4 bg-white rounded-full border-2 -translate-x-1/2 cursor-grab active:cursor-grabbing z-10 hover:scale-110 transition-transform shadow-lg"
                    style={{ left: `${maxPercent}%`, borderColor: THEME.primary }}
                    onMouseDown={() => setIsDragging('max')}
                >
                     <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 text-[10px] font-bold text-[#e6e9ef] whitespace-nowrap px-1 py-0.5 rounded border" style={{ backgroundColor: THEME.border, borderColor: '#555' }}>
                        {value[1]}
                    </div>
                </div>
            </div>
        </div>
    );
};

const UnifiedDateRangePicker: React.FC<{
    startDate: Date | null;
    endDate: Date | null;
    onChange: (start: Date | null, end: Date | null) => void;
    minDate?: Date;
    maxDate?: Date;
}> = ({ startDate, endDate, onChange, minDate, maxDate }) => {
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const [tempStart, setTempStart] = useState<Date | null>(startDate);
    const [tempEnd, setTempEnd] = useState<Date | null>(endDate);
    const [leftMonth, setLeftMonth] = useState(new Date());
    const [rightMonth, setRightMonth] = useState(new Date());
    const [startInput, setStartInput] = useState("");
    const [endInput, setEndInput] = useState("");
    const [startError, setStartError] = useState(false);
    const [endError, setEndError] = useState(false);

    const formatDateInput = (d: Date) => d.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });

    useEffect(() => {
        if (isOpen) {
            setTempStart(startDate); setTempEnd(endDate);
            setStartInput(startDate ? formatDateInput(startDate) : "");
            setEndInput(endDate ? formatDateInput(endDate) : "");
            if (startDate) setLeftMonth(new Date(startDate)); else setLeftMonth(new Date());
            if (endDate) setRightMonth(new Date(endDate)); else { const next = startDate ? new Date(startDate) : new Date(); next.setMonth(next.getMonth() + 1); setRightMonth(next); }
        }
    }, [isOpen, startDate, endDate]);

    useEffect(() => {
        const handleClick = (e: MouseEvent) => { if (containerRef.current && !containerRef.current.contains(e.target as Node)) setIsOpen(false); };
        if (isOpen) document.addEventListener('mousedown', handleClick);
        return () => document.removeEventListener('mousedown', handleClick);
    }, [isOpen]);

    const parseInput = (str: string): Date | null => {
        const parts = str.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
        if (!parts) { const d = new Date(str); return !isNaN(d.getTime()) ? d : null; }
        const m = parseInt(parts[1], 10) - 1; const d = parseInt(parts[2], 10); const y = parseInt(parts[3], 10);
        const date = new Date(y, m, d); return date.getMonth() === m ? date : null;
    };

    const handleInputBlur = (type: 'start' | 'end') => {
        const val = type === 'start' ? startInput : endInput;
        if (!val.trim()) { if (type === 'start') { setTempStart(null); setStartError(false); } else { setTempEnd(null); setEndError(false); } return; }
        const d = parseInput(val);
        if (d) {
            if (type === 'start') { setTempStart(d); setStartError(false); setLeftMonth(d); if (tempEnd && d > tempEnd) { setTempEnd(null); setEndInput(""); } } 
            else { setTempEnd(d); setEndError(false); setRightMonth(d); }
        } else { if (type === 'start') setStartError(true); else setEndError(true); }
    };

    const handleDateClick = (d: Date) => {
        if (!tempStart) { setTempStart(d); setStartInput(formatDateInput(d)); setStartError(false); } 
        else if (!tempEnd) { if (d < tempStart) { setTempStart(d); setStartInput(formatDateInput(d)); } else { setTempEnd(d); setEndInput(formatDateInput(d)); } setEndError(false); } 
        else { setTempStart(d); setStartInput(formatDateInput(d)); setTempEnd(null); setEndInput(""); setStartError(false); setEndError(false); }
    };

    const renderCalendarGrid = (viewDate: Date) => {
        const year = viewDate.getFullYear(); const month = viewDate.getMonth();
        const firstDayOfMonth = new Date(year, month, 1); const startDayOfWeek = firstDayOfMonth.getDay(); 
        const days = []; const gridStart = new Date(year, month, 1 - startDayOfWeek);
        
        for (let i = 0; i < 42; i++) {
            const d = new Date(gridStart); d.setDate(gridStart.getDate() + i);
            const isCurrentMonth = d.getMonth() === month;
            const isSelectedStart = tempStart && isSameDay(d, tempStart);
            const isSelectedEnd = tempEnd && isSameDay(d, tempEnd);
            const isInRange = tempStart && tempEnd && d > tempStart && d < tempEnd;
            
            let bgClass = ''; let textClass = 'text-white'; let hoverClass = `hover:bg-[${THEME.border}]`;
            if (!isCurrentMonth) textClass = 'text-[#4b5563]';
            if (isSelectedStart || isSelectedEnd) { bgClass = `text-[#0c0f14] font-bold rounded-full`; textClass = 'text-[#0c0f14]'; hoverClass = ''; } 
            else if (isInRange) { bgClass = 'bg-[#F3C648]/20'; hoverClass = 'hover:bg-[#F3C648]/30'; }
            
            const style = (isSelectedStart || isSelectedEnd) ? { backgroundColor: THEME.primary } : {};

            days.push(
                <button key={i} onClick={() => handleDateClick(d)} className={`w-8 h-8 text-xs flex items-center justify-center mx-auto transition-colors rounded-full ${bgClass} ${textClass} ${hoverClass}`} style={style}>
                    {d.getDate()}
                </button>
            );
        }
        return days;
    };

    const displayString = (startDate || endDate) ? `${startDate ? formatDateInput(startDate) : '...'} - ${endDate ? formatDateInput(endDate) : '...'}` : 'Select Date Range';

    return (
        <div className="relative" ref={containerRef}>
             <button onClick={() => setIsOpen(!isOpen)} className={`flex items-center gap-2 px-3 py-1 rounded text-xs text-white hover:border-[#F3C648] transition-colors ${isOpen ? 'border-[#F3C648]' : ''}`} style={{ backgroundColor: THEME.elementBg, border: `1px solid ${THEME.border}` }}>
                <svg className="text-white" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
                <span className="min-w-[160px] text-left whitespace-nowrap">{displayString}</span>
            </button>
            {isOpen && (
                <div className="absolute bottom-full right-0 mb-2 shadow-2xl z-[9999] p-4 flex flex-col gap-4 w-[600px] rounded-lg" style={{ backgroundColor: THEME.panelBg, border: `1px solid ${THEME.border}` }}>
                    <div className="flex gap-8 justify-between">
                        <div className="flex-1">
                            <label className="block text-[10px] text-white mb-1 uppercase font-bold">Start Date</label>
                            <div className={`flex items-center rounded-md px-2 py-1.5 ${startError ? 'border-red-500' : 'focus-within:border-[#F3C648]'}`} style={{ backgroundColor: THEME.inputBg, border: `1px solid ${THEME.border}` }}>
                                <input type="text" value={startInput} onChange={e => { setStartInput(e.target.value); setStartError(false); }} onBlur={() => handleInputBlur('start')} placeholder="MM/DD/YYYY" className="bg-transparent border-none outline-none text-xs text-white w-full placeholder-gray-600"/>
                            </div>
                        </div>
                        <div className="flex-1">
                             <label className="block text-[10px] text-white mb-1 uppercase font-bold">End Date</label>
                             <div className={`flex items-center rounded-md px-2 py-1.5 ${endError ? 'border-red-500' : 'focus-within:border-[#F3C648]'}`} style={{ backgroundColor: THEME.inputBg, border: `1px solid ${THEME.border}` }}>
                                <input type="text" value={endInput} onChange={e => { setEndInput(e.target.value); setEndError(false); }} onBlur={() => handleInputBlur('end')} placeholder="MM/DD/YYYY" className="bg-transparent border-none outline-none text-xs text-white w-full placeholder-gray-600"/>
                             </div>
                        </div>
                    </div>
                    <div className="flex gap-8 pt-4" style={{ borderTop: `1px solid ${THEME.border}` }}>
                        <div className="flex-1">
                            <div className="flex items-center justify-between mb-3"><span className="font-semibold text-sm text-white">{leftMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }).toUpperCase()}</span><div className="flex gap-1"><button onClick={() => setLeftMonth(new Date(leftMonth.getFullYear(), leftMonth.getMonth() - 1, 1))} className={`p-1 hover:bg-[${THEME.border}] rounded text-white`}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6"></polyline></svg></button><button onClick={() => setLeftMonth(new Date(leftMonth.getFullYear(), leftMonth.getMonth() + 1, 1))} className={`p-1 hover:bg-[${THEME.border}] rounded text-white`}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6"></polyline></svg></button></div></div>
                            <div className="grid grid-cols-7 gap-1 mb-2">{['S','M','T','W','T','F','S'].map(d => <div key={d} className="text-center text-[10px] text-gray-400 font-bold">{d}</div>)}</div>
                            <div className="grid grid-cols-7 gap-y-1">{renderCalendarGrid(leftMonth)}</div>
                        </div>
                        <div className="flex-1">
                            <div className="flex items-center justify-between mb-3"><span className="font-semibold text-sm text-white">{rightMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }).toUpperCase()}</span><div className="flex gap-1"><button onClick={() => setRightMonth(new Date(rightMonth.getFullYear(), rightMonth.getMonth() - 1, 1))} className={`p-1 hover:bg-[${THEME.border}] rounded text-white`}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6"></polyline></svg></button><button onClick={() => setRightMonth(new Date(rightMonth.getFullYear(), rightMonth.getMonth() + 1, 1))} className={`p-1 hover:bg-[${THEME.border}] rounded text-white`}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6"></polyline></svg></button></div></div>
                            <div className="grid grid-cols-7 gap-1 mb-2">{['S','M','T','W','T','F','S'].map(d => <div key={d} className="text-center text-[10px] text-gray-400 font-bold">{d}</div>)}</div>
                            <div className="grid grid-cols-7 gap-y-1">{renderCalendarGrid(rightMonth)}</div>
                        </div>
                    </div>
                    <div className="flex justify-end gap-2 pt-2" style={{ borderTop: `1px solid ${THEME.border}` }}>
                        <button onClick={() => setIsOpen(false)} className={`px-4 py-2 text-xs font-medium text-[#e6e9ef] hover:bg-[${THEME.border}] rounded transition-colors`}>Cancel</button>
                        <button onClick={() => { onChange(tempStart, tempEnd); setIsOpen(false); }} className="px-4 py-2 text-xs font-bold rounded transition-colors" style={{ backgroundColor: THEME.primary, color: THEME.primaryText }}>Apply</button>
                    </div>
                </div>
            )}
        </div>
    );
};

const StackedBarChart: React.FC<{
    data: { label: string; counts: Record<string, number>; total: number }[];
    severities: string[];
    activeSeverities: Set<string>;
    colorMap: Record<string, string>;
    chartMode: 'absolute' | 'proportional';
    containerHeight: number;
    formatXLabel?: (label: string) => string;
    showXLabels?: boolean;
    title?: string;
    enableDrag?: boolean;
    onDragSelect?: (start: number, end: number) => void;
}> = ({ data, severities, activeSeverities, colorMap, chartMode, containerHeight, formatXLabel, showXLabels = true, title, enableDrag, onDragSelect }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [containerWidth, setContainerWidth] = useState(0);
    const [selection, setSelection] = useState<{start: number, end: number} | null>(null);
    const [isDragging, setIsDragging] = useState(false);
    const barRefs = useRef<(HTMLDivElement | null)[]>([]);
    
    // Tooltip State
    const [hoveredData, setHoveredData] = useState<{ x: number, y: number, item: any, total: number } | null>(null);

    useEffect(() => {
        if (!containerRef.current) return;
        const ro = new ResizeObserver(entries => { for (const entry of entries) { setContainerWidth(entry.contentRect.width); } });
        ro.observe(containerRef.current);
        return () => ro.disconnect();
    }, []);

    useEffect(() => { setSelection(null); setIsDragging(false); }, [data]);
    useEffect(() => {
        const handleMouseUp = () => { if (isDragging && selection && onDragSelect) { onDragSelect(Math.min(selection.start, selection.end), Math.max(selection.start, selection.end)); } setIsDragging(false); setSelection(null); };
        if (isDragging) window.addEventListener('mouseup', handleMouseUp);
        return () => window.removeEventListener('mouseup', handleMouseUp);
    }, [isDragging, selection, onDragSelect]);

    const handleBarMouseDown = (index: number, e: React.MouseEvent) => {
        if (!enableDrag) return; if (e.button !== 0) return; e.preventDefault(); setIsDragging(true); setSelection({start: index, end: index});
    };
    const handleBarMouseEnter = (index: number) => { if (isDragging) setSelection(prev => prev ? ({ ...prev, end: index }) : null); };

    const renderOverlay = () => {
        if (!selection || !containerRef.current) return null;
        const s = Math.min(selection.start, selection.end); const e = Math.max(selection.start, selection.end);
        const startEl = barRefs.current[s]; const endEl = barRefs.current[e]; if (!startEl || !endEl) return null;
        const startLeft = startEl.offsetLeft; const width = (endEl.offsetLeft + endEl.offsetWidth) - startLeft;
        return <div className="absolute top-0 bottom-4 pointer-events-none z-10 rounded-sm backdrop-blur-[1px]" style={{ left: startLeft, width: width, backgroundColor: `${THEME.primary}33`, border: `1px solid ${THEME.primary}` }} />;
    };

    if (data.length === 0) return <div className="flex-1 flex items-center justify-center text-white">No Data</div>;

    const maxCount = useMemo(() => {
        if (chartMode === 'proportional') return 100;
        return Math.max(...data.map(d => severities.reduce((sum, sev) => activeSeverities.has(sev) ? sum + (d.counts[sev] || 0) : sum, 0)));
    }, [data, severities, activeSeverities, chartMode]);

    const MIN_BAR_WIDTH = 12; const MAX_BAR_WIDTH = 65; const GAP_PX = 4;
    const isOverflowing = containerWidth > 0 && data.length * (MIN_BAR_WIDTH + GAP_PX) > containerWidth;
    
    return (
        <div className="flex flex-col h-full w-full relative">
            {title && <h4 className="text-center text-xs font-semibold text-white mb-2">{title}</h4>}
            <div ref={containerRef} className={`flex-1 w-full flex items-end gap-1 overflow-x-auto pb-4 px-[50px] relative ${isOverflowing ? 'justify-start' : 'justify-center'}`}>
                {renderOverlay()}
                {data.map((item, index) => {
                    const visibleTotal = severities.reduce((sum, sev) => activeSeverities.has(sev) ? sum + (item.counts[sev] || 0) : sum, 0);
                    const heightPct = chartMode === 'absolute' ? (maxCount > 0 ? (visibleTotal / maxCount) * 100 : 0) : (visibleTotal > 0 ? 100 : 0);
                    const label = formatXLabel ? formatXLabel(item.label) : item.label;
                    return (
                        <div 
                            key={item.label} 
                            ref={el => { barRefs.current[index] = el; }} 
                            onMouseDown={(e) => handleBarMouseDown(index, e)} 
                            onMouseEnter={(e) => {
                                handleBarMouseEnter(index);
                                const rect = e.currentTarget.getBoundingClientRect();
                                setHoveredData({
                                    x: rect.left + rect.width / 2,
                                    y: rect.top,
                                    item: item,
                                    total: visibleTotal
                                });
                            }}
                            onMouseLeave={() => setHoveredData(null)}
                            className={`flex flex-col items-center group min-w-[12px] flex-1 h-full justify-end relative max-w-[65px] ${enableDrag ? 'cursor-crosshair' : 'cursor-default'}`}
                        >
                            <div className="relative w-full flex flex-col justify-end h-full pb-6">
                                {chartMode === 'absolute' && (<div className="w-full flex justify-center mb-1 h-4">{index % 4 === 0 && visibleTotal > 0 && (<span className="text-[10px] text-white font-mono whitespace-nowrap opacity-80">{visibleTotal}</span>)}</div>)}
                                <div className="w-full rounded-t-[2px] relative overflow-hidden flex flex-col-reverse transition-all duration-500 group-hover:brightness-125" style={{ height: `${Math.max(heightPct, 1)}%`, backgroundColor: `${THEME.elementBg}80` }}>
                                    {severities.map(sev => { if (!activeSeverities.has(sev) || !item.counts[sev]) return null; return <div key={sev} className="w-full transition-all duration-300 border-t border-black/10" style={{ height: `${visibleTotal > 0 ? (item.counts[sev] / visibleTotal) * 100 : 0}%`, backgroundColor: colorMap[sev] || '#6c757d' }} />; })}
                                </div>
                            </div>
                            <div className="absolute bottom-0 w-full pt-1 h-5" style={{ borderTop: `1px solid ${THEME.border}` }}>{showXLabels && index % 6 === 0 && (<span className="absolute top-1 left-1/2 -translate-x-1/2 text-[10px] text-white whitespace-nowrap">{label}</span>)}</div>
                        </div>
                    );
                })}
            </div>
            {hoveredData && createPortal(
                <div 
                    className="fixed z-[9999] pointer-events-none bg-[#1a1a1a] border border-[#404040] rounded shadow-2xl p-3 text-xs min-w-[180px]"
                    style={{ 
                        left: hoveredData.x, 
                        top: hoveredData.y - 10, 
                        transform: 'translate(-50%, -100%)' 
                    }}
                >
                    <div className="font-bold text-white mb-2 pb-1 border-b border-[#404040]">
                        {formatXLabel ? formatXLabel(hoveredData.item.label) : hoveredData.item.label}
                    </div>
                    <div className="space-y-1">
                        {/* Reverse the mapping to match visual stack (Top -> Bottom) */}
                        {[...severities].reverse().map(sev => {
                             if (!activeSeverities.has(sev)) return null;
                             const count = hoveredData.item.counts[sev] || 0;
                             return (
                                <div key={sev} className="flex items-center justify-between gap-4">
                                    <div className="flex items-center gap-2">
                                         <div className="w-2 h-2 rounded-full shadow-sm" style={{ backgroundColor: colorMap[sev] || '#6c757d' }}></div>
                                         <span className="text-[#e6e9ef]">{sev}</span>
                                    </div>
                                    <span className={`font-mono font-bold ${count === 0 ? 'text-[#4b5563]' : 'text-white'}`}>{count}</span>
                                </div>
                             );
                        })}
                    </div>
                    <div className="mt-2 pt-2 border-t border-[#404040] flex justify-between items-center">
                        <span className="text-[#aab0bb] font-semibold">Total</span>
                        <span className="font-mono font-bold text-[#F3C648]">{hoveredData.total}</span>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}

const TURNING_MOTION_OPTIONS = [
    { id: 'Left Turn', label: 'Left Turn', icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 20 V10 A5 5 0 0 0 10 5 H4" /><polyline points="8 9 4 5 8 1" /></svg> },
    { id: 'Left Veer', label: 'Left Veer', icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 20 C14 13 10 7 6 3" /><polyline points="10 3 6 3 6 7" /></svg> },
    { id: 'Straight', label: 'Straight', icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="21" x2="12" y2="3" /><polyline points="8 7 12 3 16 7" /></svg> },
    { id: 'Right Veer', label: 'Right Veer', icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 20 C10 13 14 7 18 3" /><polyline points="14 3 18 3 18 7" /></svg> },
    { id: 'Right Turn', label: 'Right Turn', icon: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 20 V10 A5 5 0 0 1 14 5 H20" /><polyline points="16 1 20 5 16 9" /></svg> }
];

const MapControls: React.FC<any> = ({ 
  mapTheme, setMapTheme, showHbaVisuals, maxHeight,
  severities = [], activeSeverities = new Set(), colorMap = {}, onToggle, onReset, isDirty,
  selectionTool, setSelectionTool, hasSelection, onClearSelection,
  routeBufferFeet, setRouteBufferFeet, onApplyRouteSelection, onClearRoutePoints, routePointsCount, isRouteLoading,
  activeDirections = new Set(), onToggleDirection, visMode, setVisMode,
  visSettings, setVisSettings, colorRampIndex, setColorRampIndex, isRampReversed, setIsRampReversed,
  pointDisplayMode, setPointDisplayMode, speedFilters, setSpeedFilters,
  activeTurningMotions, onToggleTurningMotion
}) => {
  const [isRampMenuOpen, setIsRampMenuOpen] = useState(false);
  const rampMenuRef = useRef<HTMLDivElement>(null);
  const [expandedCategories, setExpandedCategories] = useState({ display: true, filters: true });
  const [expandedSections, setExpandedSections] = useState({ visualization: true, colorRamp: true, basemap: true, severity: true, selectionTools: true, directionFilter: true, speedFilter: true, turningMotion: true });

  const toggleCategory = (key: keyof typeof expandedCategories) => setExpandedCategories(prev => ({ ...prev, [key]: !prev[key] }));
  const toggleSection = (key: keyof typeof expandedSections) => setExpandedSections(prev => ({ ...prev, [key]: !prev[key] }));

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => { if (rampMenuRef.current && !rampMenuRef.current.contains(event.target as Node)) setIsRampMenuOpen(false); };
    if (isRampMenuOpen) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isRampMenuOpen]);

  const CollapseIcon = ({ isOpen }: { isOpen: boolean }) => (
     <svg className={`w-4 h-4 text-[#aab0bb] transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
  );

  const renderSection = (key: keyof typeof expandedSections, title: string, content: React.ReactNode) => (
      <div className="mb-2 last:mb-0">
        <button onClick={() => toggleSection(key)} className="w-full flex items-center justify-between mb-2 group">
            <h3 className="text-xs font-semibold text-[#aab0bb] uppercase group-hover:text-white transition-colors">{title}</h3>
            <div className="group-hover:text-white transition-colors"><CollapseIcon isOpen={expandedSections[key]} /></div>
        </button>
        {expandedSections[key] && <div className="pl-1">{content}</div>}
      </div>
  );

  return (
    <div className="backdrop-blur shadow-xl overflow-y-auto flex flex-col w-80 text-[#e6e9ef] transition-all duration-300 scrollbar-thin scrollbar-thumb-[#404040] scrollbar-track-transparent rounded-lg" style={{ maxHeight: maxHeight || '75vh', backgroundColor: `${THEME.panelBg}E6`, border: `1px solid ${THEME.border}` }}>
      <div className="relative">
        <div className="sticky top-0 z-20 flex items-center justify-between p-4 py-3 shadow-sm cursor-pointer select-none" style={{ backgroundColor: THEME.panelBg, borderBottom: `1px solid ${THEME.border}` }} onClick={() => toggleCategory('display')}>
            <h3 className="text-sm font-bold text-[#e6e9ef]">Display Settings</h3>
            <div className="flex items-center gap-2">
                {isDirty && onReset && ( <button onClick={(e) => { e.stopPropagation(); onReset(); }} className="text-[10px] bg-[#2a0f14] text-[#ffb3b3] border border-[#4a1e26] px-2 py-1 rounded hover:bg-[#4a1e26]">Reset All</button> )}
                <CollapseIcon isOpen={expandedCategories.display} />
            </div>
        </div>
        {expandedCategories.display && (
            <div className="p-4 pt-2 space-y-4">
                {renderSection('basemap', 'Basemap', (
                    <div className="flex rounded p-0.5" style={{ backgroundColor: THEME.inputBg, border: `1px solid ${THEME.border}` }}>
                        {(['dark', 'light', 'satellite'] as MapTheme[]).map(t => (
                            <button key={t} onClick={() => setMapTheme(t)} className={`flex-1 py-1 text-[10px] font-medium rounded transition-colors capitalize ${mapTheme === t ? 'text-[#0c0f14]' : 'text-[#aab0bb] hover:text-white'}`} style={mapTheme === t ? { backgroundColor: THEME.primary } : {}}>{t === 'satellite' ? 'Sat' : t}</button>
                        ))}
                    </div>
                ))}
                {showHbaVisuals && (
                    <>
                        {renderSection('visualization', 'Visualization', (
                            <div>
                                <div className="flex rounded p-0.5 mb-3" style={{ backgroundColor: THEME.inputBg, border: `1px solid ${THEME.border}` }}>
                                    <button onClick={() => setVisMode && setVisMode('points')} className={`flex-1 py-1 text-xs font-medium rounded transition-colors ${visMode === 'points' ? 'text-[#0c0f14]' : 'text-[#aab0bb] hover:text-white'}`} style={visMode === 'points' ? { backgroundColor: THEME.primary } : {}}>Points</button>
                                    <button onClick={() => setVisMode && setVisMode('heatmap')} className={`flex-1 py-1 text-xs font-medium rounded transition-colors ${visMode === 'heatmap' ? 'text-[#0c0f14]' : 'text-[#aab0bb] hover:text-white'}`} style={visMode === 'heatmap' ? { backgroundColor: THEME.primary } : {}}>Heatmap</button>
                                </div>
                                <div className="rounded p-2 space-y-3" style={{ backgroundColor: THEME.inputBg, border: `1px solid ${THEME.border}` }}>
                                    {visMode === 'points' && visSettings && setVisSettings && (
                                        <div>
                                            <div className="flex justify-between items-center mb-1"><label className="text-[10px] text-[#aab0bb]">Point Size</label><span className="text-[10px] font-mono">{visSettings.pointSize.toFixed(1)}x</span></div>
                                            <input type="range" min="0.5" max="3.0" step="0.1" value={visSettings.pointSize} onChange={(e) => setVisSettings({...visSettings, pointSize: parseFloat(e.target.value)})} className="w-full h-1 bg-[#2a3550] rounded-lg appearance-none cursor-pointer accent-[#F3C648]" />
                                            <div className="mt-3 pt-2" style={{ borderTop: `1px solid ${THEME.border}` }}>
                                                <div className="flex justify-between items-center mb-1"><label className="text-[10px] text-[#aab0bb]">Point Location</label></div>
                                                <div className="flex rounded p-0.5" style={{ backgroundColor: THEME.inputBg, border: `1px solid ${THEME.border}` }}>
                                                    <button onClick={() => setPointDisplayMode && setPointDisplayMode('start')} className={`flex-1 py-1 text-[10px] font-medium rounded transition-colors ${pointDisplayMode === 'start' ? 'text-[#0c0f14]' : 'text-[#aab0bb] hover:text-white'}`} style={pointDisplayMode === 'start' ? { backgroundColor: THEME.primary } : {}}>Start Point</button>
                                                    <button onClick={() => setPointDisplayMode && setPointDisplayMode('end')} className={`flex-1 py-1 text-[10px] font-medium rounded transition-colors ${pointDisplayMode === 'end' ? 'text-[#0c0f14]' : 'text-[#aab0bb] hover:text-white'}`} style={pointDisplayMode === 'end' ? { backgroundColor: THEME.primary } : {}}>End Point</button>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                    {visMode === 'heatmap' && visSettings && setVisSettings && (
                                        <>
                                            <div><div className="flex justify-between items-center mb-1"><label className="text-[10px] text-[#aab0bb]">Size (Radius)</label><span className="text-[10px] font-mono">{visSettings.heatRadius}px</span></div><input type="range" min="1" max="15" step="1" value={visSettings.heatRadius} onChange={(e) => setVisSettings({...visSettings, heatRadius: parseInt(e.target.value)})} className="w-full h-1 bg-[#2a3550] rounded-lg appearance-none cursor-pointer accent-[#F3C648]" /></div>
                                            <div><div className="flex justify-between items-center mb-1"><label className="text-[10px] text-[#aab0bb]">Intensity (Blur)</label><span className="text-[10px] font-mono">{visSettings.heatBlur}px</span></div><input type="range" min="1" max="15" step="1" value={visSettings.heatBlur} onChange={(e) => setVisSettings({...visSettings, heatBlur: parseInt(e.target.value)})} className="w-full h-1 bg-[#2a3550] rounded-lg appearance-none cursor-pointer accent-[#F3C648]" /></div>
                                        </>
                                    )}
                                </div>
                            </div>
                        ))}
                        {renderSection('colorRamp', 'Color Ramp', (
                            <div className="flex gap-2" ref={rampMenuRef}>
                                <div className="relative flex-1">
                                    <button onClick={() => setIsRampMenuOpen(!isRampMenuOpen)} className="w-full h-8 rounded flex items-center px-2 gap-2 hover:border-[#F3C648] transition-colors" style={{ backgroundColor: THEME.inputBg, border: `1px solid ${THEME.border}` }}><div className="flex-1 h-4 rounded-sm" style={{ background: `linear-gradient(to right, ${isRampReversed ? [...COLOR_RAMPS[colorRampIndex!].colors].reverse().join(',') : COLOR_RAMPS[colorRampIndex!].colors.join(',')})` }}></div><svg className="text-[#aab0bb]" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 9l6 6 6-6"/></svg></button>
                                    {isRampMenuOpen && setColorRampIndex && (
                                        <div className="absolute top-full left-0 right-0 mt-1 shadow-xl z-[2000] max-h-48 overflow-y-auto rounded" style={{ backgroundColor: THEME.panelBg, border: `1px solid ${THEME.border}` }}>
                                            {COLOR_RAMPS.map((ramp, idx) => ( <button key={idx} onClick={() => { setColorRampIndex(idx); setIsRampMenuOpen(false); }} className={`w-full p-2 flex flex-col gap-1 hover:bg-[${THEME.elementBg}] ${colorRampIndex === idx ? 'bg-[#1f1f1f]' : ''}`}> <span className="text-[10px] text-[#aab0bb] text-left">{ramp.name}</span> <div className="w-full h-3 rounded-sm" style={{ background: `linear-gradient(to right, ${isRampReversed ? [...ramp.colors].reverse().join(',') : ramp.colors.join(',')})` }}></div> </button> ))}
                                        </div>
                                    )}
                                </div>
                                <button onClick={() => setIsRampReversed && setIsRampReversed(!isRampReversed)} className={`h-8 w-8 flex items-center justify-center rounded border transition-colors ${isRampReversed ? 'border-[#F3C648] text-[#0c0f14]' : 'text-[#aab0bb] hover:text-white hover:border-[#F3C648]'}`} style={isRampReversed ? { backgroundColor: THEME.primary } : { backgroundColor: THEME.inputBg, borderColor: THEME.border }} title="Reverse Ramp"> <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l-5 5L4 4"/></svg> </button>
                            </div>
                        ))}
                    </>
                )}
            </div>
        )}
      </div>

      {showHbaVisuals && (
          <div className="relative" style={{ borderTop: `1px solid ${THEME.border}` }}>
               <div className="sticky top-0 z-20 flex items-center justify-between p-4 py-3 shadow-sm cursor-pointer select-none" style={{ backgroundColor: THEME.panelBg, borderBottom: `1px solid ${THEME.border}` }} onClick={() => toggleCategory('filters')}>
                  <h3 className="text-sm font-bold text-[#e6e9ef]">Filters</h3>
                  <div className="flex items-center gap-2"> <CollapseIcon isOpen={expandedCategories.filters} /> </div>
              </div>
              {expandedCategories.filters && (
                  <div className="p-4 pt-2 space-y-4">
                      {renderSection('severity', 'Severity', (
                           <div className="space-y-2">
                              {severities.map((sev: string) => ( <div key={sev} className="flex items-center gap-2 cursor-pointer hover:bg-white/5 p-1 rounded" onClick={() => onToggle && onToggle(sev)}> <div className={`w-4 h-4 rounded-full border border-white/10 transition-opacity ${activeSeverities.has(sev) ? 'opacity-100' : 'opacity-30'}`} style={{ backgroundColor: colorMap[sev] || '#6c757d' }} /> <span className={`text-xs transition-opacity flex-1 ${activeSeverities.has(sev) ? 'opacity-100' : 'opacity-50'}`}>{sev}</span> </div> ))}
                          </div>
                      ))}
                      {renderSection('selectionTools', 'Selection Tools', (
                          <div>
                              <div className="flex gap-1">
                                  {['box', 'lasso', 'route'].map(tool => (
                                      <button key={tool} onClick={() => setSelectionTool && setSelectionTool(selectionTool === tool ? null : tool as any)} className={`flex-1 text-xs py-1.5 px-2 rounded border transition-colors ${selectionTool === tool ? 'border-[#F3C648] text-[#0c0f14]' : 'hover:border-[#F3C648]'}`} style={selectionTool === tool ? { backgroundColor: THEME.primary } : { backgroundColor: THEME.inputBg, borderColor: THEME.border }} title={`${tool} Selection`}>{tool.charAt(0).toUpperCase() + tool.slice(1)}</button>
                                  ))}
                              </div>
                              {selectionTool === 'route' && (
                                  <div className="mt-2 p-2 rounded border space-y-2" style={{ backgroundColor: THEME.inputBg, borderColor: THEME.border }}>
                                      <p className="text-[10px] text-[#aab0bb]">Click map to add waypoints.</p>
                                      <div className="flex items-center gap-2"><label className="text-xs whitespace-nowrap">Buffer (ft)</label><input type="number" value={routeBufferFeet} onChange={(e) => setRouteBufferFeet && setRouteBufferFeet(Number(e.target.value))} className="w-full rounded px-1 py-0.5 text-xs focus:border-[#F3C648] outline-none" style={{ backgroundColor: THEME.elementBg, border: `1px solid ${THEME.border}` }} /></div>
                                      <div className="flex gap-2">
                                          <button onClick={onApplyRouteSelection} disabled={routePointsCount < 2 || isRouteLoading} className={`flex-1 text-xs py-1 rounded border font-semibold ${routePointsCount < 2 ? 'bg-gray-800 border-gray-700 text-gray-500' : 'border-[#F3C648] text-[#0c0f14] hover:bg-[#d2a93c]'}`} style={routePointsCount >= 2 ? { backgroundColor: THEME.primary } : {}}>{isRouteLoading ? '...' : 'Apply'}</button>
                                          <button onClick={onClearRoutePoints} className="flex-1 text-xs py-1 rounded border border-[#4a1e26] bg-[#2a0f14] text-[#ffb3b3] hover:bg-[#4a1e26]">Reset</button>
                                      </div>
                                  </div>
                              )}
                          </div>
                      ))}
                      {renderSection('directionFilter', 'Direction Filter', (
                          <div className="grid grid-cols-3 gap-1 w-32 mx-auto mb-3">
                              {['NW', 'N', 'NE', 'W', '', 'E', 'SW', 'S', 'SE'].map((dir, i) => {
                                  if (!dir) return <div key={i} className="bg-transparent" />;
                                  const isActive = activeDirections.has(dir);
                                  return ( <button key={dir} onClick={() => onToggleDirection && onToggleDirection(dir)} className={`aspect-square text-xs font-bold rounded border transition-colors flex items-center justify-center ${isActive ? 'border-[#F3C648] text-[#0c0f14]' : 'text-[#aab0bb] hover:border-[#F3C648] hover:text-white'}`} style={isActive ? { backgroundColor: THEME.primary } : { backgroundColor: THEME.inputBg, borderColor: THEME.border }} title={`Toggle ${dir}`}>{dir}</button> );
                              })}
                          </div>
                      ))}
                      {renderSection('speedFilter', 'Speed Filter', (
                          <div className="px-1 pt-2">
                              {speedFilters && setSpeedFilters && (
                                  <> <RangeSlider label="Start Speed" min={0} max={120} step={5} value={speedFilters.start} onChange={(v) => setSpeedFilters({...speedFilters, start: v})} /> <RangeSlider label="End Speed" min={0} max={120} step={5} value={speedFilters.end} onChange={(v) => setSpeedFilters({...speedFilters, end: v})} /> </>
                              )}
                          </div>
                      ))}
                      {renderSection('turningMotion', 'Turning Motion', (
                          <div className="flex gap-1 justify-between px-1 pt-2">
                              {TURNING_MOTION_OPTIONS.map((opt) => {
                                  const isActive = activeTurningMotions?.has(opt.id);
                                  return ( <button key={opt.id} onClick={() => onToggleTurningMotion && onToggleTurningMotion(opt.id)} className={`w-10 h-10 flex items-center justify-center rounded border transition-colors ${isActive ? 'border-[#F3C648] text-[#0c0f14]' : 'text-[#aab0bb] hover:border-[#F3C648] hover:text-white'}`} style={isActive ? { backgroundColor: THEME.primary } : { backgroundColor: THEME.inputBg, borderColor: THEME.border }} title={opt.label}> {opt.icon} </button> );
                              })}
                          </div>
                      ))}
                  </div>
              )}
          </div>
      )}
    </div>
  );
};

// ... HbaBottomPanel with updated color handling ...
const HbaBottomPanel: React.FC<any> = ({ 
    activeTab, setActiveTab, timelineData, speedData, severities, activeSeverities, colorMap, timelineMode, setTimelineMode,
    dateRange, onDateRangeChange, canUndoDateRange, onUndoDateRange, dataDateExtent, height, setHeight
}) => {
  const [isResizing, setIsResizing] = useState(false);
  const [chartMode, setChartMode] = useState<'absolute' | 'proportional'>('absolute');

  useEffect(() => {
      const handleMouseMove = (e: MouseEvent) => { if (!isResizing) return; const newHeight = window.innerHeight - e.clientY; if (newHeight >= 100 && newHeight <= window.innerHeight - 100) setHeight(newHeight); };
      const handleMouseUp = () => setIsResizing(false);
      if (isResizing) { window.addEventListener('mousemove', handleMouseMove); window.addEventListener('mouseup', handleMouseUp); }
      return () => { window.removeEventListener('mousemove', handleMouseMove); window.removeEventListener('mouseup', handleMouseUp); };
  }, [isResizing, setHeight]);

  const formatXLabel = (label: string) => {
    if (timelineMode === 'dayOfWeek' || timelineMode === 'hourOfDay') return label;
    try {
        const toUSDate = (y: string, m: string | number, d: string | number) => `${m.toString().padStart(2, '0')}/${d.toString().padStart(2, '0')}/${y.length === 4 ? y.slice(2) : y}`;
        if (timelineMode === 'weekly') { const parts = label.split('-'); if (parts.length === 3) return toUSDate(parts[0], parts[1], parts[2]); } 
        else if (timelineMode === 'monthly') { const parts = label.split('-'); if (parts.length === 2) return toUSDate(parts[0], parts[1], '01'); } 
        else if (timelineMode === 'quarterly') { const parts = label.split('-'); if (parts.length === 2) { const q = parseInt(parts[1].replace('Q', ''), 10); return toUSDate(parts[0], ((q - 1) * 3) + 1, '01'); } }
    } catch (e) {}
    return (label.length > 5 && label.includes('-')) ? label.slice(5) : label;
  };

  const handleChartDragSelect = (start: number, end: number) => {
    if (!timelineData.length) return;
    const startItem = timelineData[start]; const endItem = timelineData[end];
    if (!startItem || !endItem) return;
    const parseStart = (k: string) => {
        if (timelineMode === 'weekly') return new Date(k);
        if (timelineMode === 'monthly') { const [y, m] = k.split('-'); return new Date(parseInt(y), parseInt(m)-1, 1); }
        if (timelineMode === 'quarterly') { const [y, q] = k.split('-'); return new Date(parseInt(y), (parseInt(q.replace('Q', ''))-1)*3, 1); }
        return null;
    };
    const getEndOfPeriod = (k: string) => {
         const start = parseStart(k); if (!start) return null;
         const end = new Date(start);
         if (timelineMode === 'weekly') end.setDate(end.getDate() + 6);
         else if (timelineMode === 'monthly') { end.setMonth(end.getMonth() + 1); end.setDate(0); }
         else if (timelineMode === 'quarterly') { end.setMonth(end.getMonth() + 3); end.setDate(0); }
         end.setHours(23, 59, 59, 999); return end;
    };
    const d1 = parseStart(startItem.label); const d2 = getEndOfPeriod(endItem.label);
    if (d1 && d2) onDateRangeChange(d1, d2);
  };
  
  return (
    <div className="absolute bottom-0 left-0 right-0 backdrop-blur z-[2000] flex flex-col text-[#e6e9ef]" style={{ height: height, backgroundColor: `${THEME.panelBg}E6`, borderTop: `1px solid ${THEME.border}` }}>
      <div className="w-full h-3 absolute top-0 left-0 cursor-row-resize group flex items-start justify-center z-10" onMouseDown={(e) => { e.preventDefault(); setIsResizing(true); }}><div className="w-16 h-1 bg-[#2a3550] rounded-full mt-1 group-hover:bg-[#F3C648] transition-colors" /></div>
      <div className="flex items-center justify-between mb-2 px-4 pt-3">
        <div className="flex gap-1 rounded p-0.5" style={{ backgroundColor: THEME.inputBg, border: `1px solid ${THEME.border}` }}>
            <button onClick={() => setActiveTab('timeline')} className={`px-3 py-0.5 text-xs font-semibold rounded transition-colors ${activeTab === 'timeline' ? 'text-[#0c0f14]' : 'text-white hover:text-gray-200'}`} style={activeTab === 'timeline' ? { backgroundColor: THEME.primary } : {}}>Timeline</button>
            <button onClick={() => setActiveTab('speeds')} className={`px-3 py-0.5 text-xs font-semibold rounded transition-colors ${activeTab === 'speeds' ? 'text-[#0c0f14]' : 'text-white hover:text-gray-200'}`} style={activeTab === 'speeds' ? { backgroundColor: THEME.primary } : {}}>Speeds</button>
        </div>
        <div className="flex items-center gap-3">
            <button onClick={onUndoDateRange} disabled={!canUndoDateRange} className={`p-1.5 rounded border transition-colors flex items-center justify-center w-8 h-8 ${canUndoDateRange ? 'text-white hover:border-[#F3C648]' : 'bg-transparent border-transparent text-gray-600 cursor-not-allowed'}`} style={canUndoDateRange ? { backgroundColor: THEME.inputBg, borderColor: THEME.border } : {}} title="Undo Date Filter Change"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 14 4 9 9 4"></polyline><path d="M20 20v-7a4 4 0 0 0-4-4H4"></path></svg></button>
            <UnifiedDateRangePicker startDate={dateRange.start} endDate={dateRange.end} onChange={onDateRangeChange} minDate={dataDateExtent?.min} maxDate={dataDateExtent?.max} />
            <div className="h-4 w-px bg-[#404040]" />
            {activeTab === 'timeline' && (
                <div className="flex rounded p-0.5" style={{ backgroundColor: THEME.inputBg, border: `1px solid ${THEME.border}` }}>
                    {(['quarterly', 'monthly', 'weekly', 'dayOfWeek', 'hourOfDay'] as TimelineMode[]).map(mode => (
                        <button key={mode} onClick={() => setTimelineMode(mode)} className={`px-2 py-0.5 text-[10px] rounded transition-colors ${timelineMode === mode ? 'text-[#0c0f14]' : 'text-white hover:text-gray-200'}`} style={timelineMode === mode ? { backgroundColor: THEME.primary } : {}}>{ mode === 'dayOfWeek' ? 'Day' : mode === 'hourOfDay' ? 'Hour' : mode.charAt(0).toUpperCase() + mode.slice(1) }</button>
                    ))}
                </div>
            )}
             <div className="flex rounded p-0.5" style={{ backgroundColor: THEME.inputBg, border: `1px solid ${THEME.border}` }}>
                <button onClick={() => setChartMode('absolute')} className={`px-2 py-0.5 text-[10px] rounded transition-colors ${chartMode === 'absolute' ? 'text-[#0c0f14]' : 'text-white hover:text-gray-200'}`} style={chartMode === 'absolute' ? { backgroundColor: THEME.primary } : {}} title="Absolute Counts">#</button>
                <button onClick={() => setChartMode('proportional')} className={`px-2 py-0.5 text-[10px] rounded transition-colors ${chartMode === 'proportional' ? 'text-[#0c0f14]' : 'text-white hover:text-gray-200'}`} style={chartMode === 'proportional' ? { backgroundColor: THEME.primary } : {}} title="Proportional (%)">%</button>
             </div>
        </div>
      </div>
      <div className="flex-1 w-full overflow-hidden relative">
          {activeTab === 'timeline' ? (
              <StackedBarChart data={timelineData} severities={severities} activeSeverities={activeSeverities} colorMap={colorMap} chartMode={chartMode} containerHeight={height} formatXLabel={formatXLabel} enableDrag={['quarterly', 'monthly', 'weekly'].includes(timelineMode)} onDragSelect={handleChartDragSelect} />
          ) : (
              <div className="flex w-full h-full gap-4 px-4">
                  <div className="flex-1 h-full border-r border-[#404040] pr-2"> <StackedBarChart data={speedData?.start || []} severities={severities} activeSeverities={activeSeverities} colorMap={colorMap} chartMode={chartMode} containerHeight={height} title="Start Speed" showXLabels={true} /> </div>
                  <div className="flex-1 h-full pl-2"> <StackedBarChart data={speedData?.end || []} severities={severities} activeSeverities={activeSeverities} colorMap={colorMap} chartMode={chartMode} containerHeight={height} title="End Speed" showXLabels={true} /> </div>
              </div>
          )}
      </div>
    </div>
  );
};

const App: React.FC = () => {
  const [workflow, setWorkflow] = useState<Workflow>('manual');
  const [regionMode, setRegionMode] = useState<RegionMode>('find');
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('wkt');
  const [mapTheme, setMapTheme] = useState<MapTheme>('dark');
  const [appMode, setAppMode] = useState<AppMode>('landing');
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(330);
  const [isSidebarResizing, setIsSidebarResizing] = useState(false);
  const [isInputMenuOpen, setIsInputMenuOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [regionQuery, setRegionQuery] = useState('');
  const [regionSuggestions, setRegionSuggestions] = useState<any[]>([]);
  const [bufferFeet, setBufferFeet] = useState<number>(100);
  const [arcSteps, setArcSteps] = useState<number>(4);
  const [simplifyTol, setSimplifyTol] = useState<number>(10);
  const [isLoading, setIsLoading] = useState(false);
  const [isHbaLoading, setIsHbaLoading] = useState(false);
  const [previewContent, setPreviewContent] = useState('—');
  const [hbaData, setHbaData] = useState<HbaEvent[] | null>(null);
  const [hbaRawCsv, setHbaRawCsv] = useState<string | null>(null);
  const [hbaStatus, setHbaStatus] = useState<{ type: 'error' | 'success', message: string } | null>(null);
  const [showHbaVisuals, setShowHbaVisuals] = useState(false);
  const [activeSeverities, setActiveSeverities] = useState<Set<string>>(new Set());
  const [activeDirections, setActiveDirections] = useState<Set<string>>(new Set());
  const [speedFilters, setSpeedFilters] = useState<{start: [number, number], end: [number, number]}>({ start: [0, 120], end: [0, 120] });
  const [activeTurningMotions, setActiveTurningMotions] = useState<Set<string>>(new Set());
  const [renderProgress, setRenderProgress] = useState(0);
  const [isRendering, setIsRendering] = useState(false);
  const [shouldFitBounds, setShouldFitBounds] = useState(false);
  const [visMode, setVisMode] = useState<VisMode>('heatmap'); 
  const [pointDisplayMode, setPointDisplayMode] = useState<PointDisplayMode>('end');
  const [visSettings, setVisSettings] = useState({ pointSize: 1.0, heatRadius: 5, heatBlur: 5 });
  const [colorRampIndex, setColorRampIndex] = useState(0);
  const [isRampReversed, setIsRampReversed] = useState(false);
  const activeColorMap = useMemo(() => {
      const ramp = COLOR_RAMPS[colorRampIndex];
      const colors = isRampReversed ? [...ramp.colors].reverse() : ramp.colors;
      const map: Record<string, string> = {};
      SEVERITY_ORDER.forEach((sev, idx) => { map[sev] = idx < colors.length ? colors[idx] : '#6c757d'; });
      return map;
  }, [colorRampIndex, isRampReversed]);

  const [dateRange, setDateRange] = useState<{start: Date | null, end: Date | null}>({ start: null, end: null });
  const [dateRangeHistory, setDateRangeHistory] = useState<{start: Date | null, end: Date | null}[]>([]);
  const [dataDateExtent, setDataDateExtent] = useState<{min: Date, max: Date} | null>(null);
  const [timelineHeight, setTimelineHeight] = useState(260);
  const [selectionTool, setSelectionTool] = useState<'box' | 'lasso' | 'route' | null>(null);
  const [selectedEventIds, setSelectedEventIds] = useState<Set<string>>(new Set());
  const [routeBufferFeet, setRouteBufferFeet] = useState<number>(50);
  const [selectionRouteStops, setSelectionRouteStops] = useState<any[]>([]);
  const [isRouteSelectionLoading, setIsRouteSelectionLoading] = useState(false);
  const [timelineMode, setTimelineMode] = useState<TimelineMode>('weekly');
  const [bottomPanelTab, setBottomPanelTab] = useState<BottomPanelTab>('timeline');
  const [recentProjects, setRecentProjects] = useState<ProjectMetadata[]>([]);
  const [projectMenuOpenId, setProjectMenuOpenId] = useState<string | null>(null);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const [locationMetadata, setLocationMetadata] = useState<{state: string, timezone: string} | null>(null);
  const [isMetadataLoading, setIsMetadataLoading] = useState(false);

  // Publish Logic State
  const [publishingIds, setPublishingIds] = useState<Set<string>>(new Set());
  const [publishErrors, setPublishErrors] = useState<Map<string, string>>(new Map());

  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<any>(null);
  const themeLayers = useRef<Record<string, any>>({});
  const routeLayer = useRef<any>(null);
  const regionLayer = useRef<any>(null);
  const bufferLayer = useRef<any>(null);
  const hbaLayer = useRef<any>(null);
  const drawnItems = useRef<any>(null);
  const drawControl = useRef<any>(null);
  const lastZoom = useRef<number>(12);
  const renderAbortController = useRef<AbortController | null>(null);
  const selectionDrawerRef = useRef<any>(null);
  const selectionRouteLayer = useRef<any>(null);
  const manualStops = useRef<any[]>([]);
  const routeRequestId = useRef(0);
  const selectionRouteRequestId = useRef(0);

  const clearAllLayers = useCallback(() => {
    manualStops.current.forEach(m => mapInstance.current?.removeLayer(m));
    manualStops.current = [];
    routeLayer.current?.clearLayers();
    regionLayer.current?.clearLayers();
    bufferLayer.current?.clearLayers();
    drawnItems.current?.clearLayers();
    hbaLayer.current?.clearLayers();
    selectionRouteLayer.current?.clearLayers();
    setPreviewContent('—'); setShowHbaVisuals(false); setSelectedEventIds(new Set()); setActiveDirections(new Set()); setSelectionTool(null); setSelectionRouteStops([]); setRenderProgress(0); setDateRange({ start: null, end: null }); setDateRangeHistory([]); setDataDateExtent(null); setVisSettings({ pointSize: 1.0, heatRadius: 5, heatBlur: 5 }); setColorRampIndex(0); setIsRampReversed(false); setPointDisplayMode('end'); setBottomPanelTab('timeline'); setSpeedFilters({ start: [0, 120], end: [0, 120] }); setActiveTurningMotions(new Set());
    setLocationMetadata(null);
  }, []);

  useEffect(() => {
      const handleMouseMove = (e: MouseEvent) => {
          if (!isSidebarResizing) return;
          let newWidth = e.clientX;
          if (newWidth < 180) newWidth = 180;
          if (newWidth > 600) newWidth = 600;
          setSidebarWidth(newWidth);
      };
      const handleMouseUp = () => {
          setIsSidebarResizing(false);
          document.body.style.cursor = 'default';
      };

      if (isSidebarResizing) {
          window.addEventListener('mousemove', handleMouseMove);
          window.addEventListener('mouseup', handleMouseUp);
          document.body.style.cursor = 'col-resize';
      }
      return () => {
          window.removeEventListener('mousemove', handleMouseMove);
          window.removeEventListener('mouseup', handleMouseUp);
          document.body.style.cursor = 'default';
      };
  }, [isSidebarResizing]);

  const handleDateRangeChange = (start: Date | null, end: Date | null) => { setDateRangeHistory(prev => [...prev, dateRange]); setDateRange({ start, end }); };
  const handleUndoDateRange = () => { if (dateRangeHistory.length === 0) return; const prev = dateRangeHistory[dateRangeHistory.length - 1]; setDateRangeHistory(h => h.slice(0, -1)); setDateRange(prev); };
  const getActiveGeometryGeoJSON = useCallback((): GeoJSONFeature | GeoJSONFeatureCollection | null => { if (bufferLayer.current && bufferLayer.current.getLayers().length > 0) return bufferLayer.current.toGeoJSON(); if (regionLayer.current && regionLayer.current.getLayers().length > 0) return regionLayer.current.toGeoJSON(); if (routeLayer.current && routeLayer.current.getLayers().length > 0) return routeLayer.current.toGeoJSON(); return null; }, []);
  
  // ... updatePreview, fetchOSRMRoute, buildRoute ...
  const updatePreview = useCallback(async () => { 
      const geoJSON = getActiveGeometryGeoJSON(); 
      if (!geoJSON) { setPreviewContent('—'); return; } 
      const asFeatureCollection = (gj: any) => gj.type === 'FeatureCollection' ? gj : { type: 'FeatureCollection', features: [gj.type === 'Feature' ? gj : { type: 'Feature', properties: {}, geometry: gj }] }; 
      try { 
          if (outputFormat === 'geojson') { setPreviewContent(JSON.stringify(geoJSON, null, 2)); } 
          else if (outputFormat === 'wkt') { const ok = await ensureTerraformerWKT(); if (!ok) throw new Error('WKT library not loaded.'); const wktFrom = (gj: any) => gj.type === 'FeatureCollection' ? gj.features.map((f: any) => window.Terraformer.WKT.convert(f.geometry)).join('\n') : window.Terraformer.WKT.convert(gj.geometry || gj); setPreviewContent(wktFrom(geoJSON)); } 
          else if (outputFormat === 'kml') { const ok = await ensureToKml(); if (!ok) throw new Error('KML library not loaded.'); setPreviewContent(window.tokml(asFeatureCollection(geoJSON))); } 
          else if (outputFormat === 'shp') { setPreviewContent('Shapefile will be downloaded as a .zip.'); } 
      } catch (e: any) { setPreviewContent(`Error generating preview: ${e.message}`); } 
  }, [getActiveGeometryGeoJSON, outputFormat]);

  const fetchOSRMRoute = async (latlngs: any[]) => { if (latlngs.length < 2) throw new Error('Need at least 2 waypoints'); const coordsString = latlngs.map(ll => `${ll.lng.toFixed(6)},${ll.lat.toFixed(6)}`).join(';'); const url = `https://router.project-osrm.org/route/v1/driving/${coordsString}?overview=full&geometries=geojson&steps=false&alternatives=false`; const res = await fetch(url); if (!res.ok) throw new Error('OSRM network error'); const data = await res.json(); if (data.code !== 'Ok' || !data.routes?.[0]) throw new Error('OSRM returned no route'); return data.routes[0].geometry; };
  const buildRoute = useCallback(async (latlngs: any[], isManual = false) => { const requestId = ++routeRequestId.current; routeLayer.current.clearLayers(); if (latlngs.length < 2) { updatePreview(); return; } setIsLoading(true); try { const geom = await fetchOSRMRoute(latlngs); if (requestId !== routeRequestId.current) return; const layer = L.geoJSON({ type: 'Feature', properties: {}, geometry: geom }, { style: { color: '#5ac8fa', weight: 3 } }); routeLayer.current.addLayer(layer); mapInstance.current.fitBounds(routeLayer.current.getBounds(), { padding: [20, 20] }); } catch (e) { if (requestId !== routeRequestId.current) return; const layer = L.polyline(latlngs, { color: '#5ac8fa', weight: 3, dashArray: '5, 5' }); routeLayer.current.addLayer(layer); mapInstance.current.fitBounds(layer.getBounds(), { padding: [20, 20] }); } finally { if (requestId === routeRequestId.current) { setIsLoading(false); updatePreview(); } } }, [updatePreview]);

  const handleLookupMetadata = async () => {
    const geoJSON = getActiveGeometryGeoJSON();
    if (!geoJSON) return;
    setIsMetadataLoading(true); setLocationMetadata(null);
    try {
        const center = turf.center(geoJSON); const [lng, lat] = center.geometry.coordinates;
        const [geoRes, weatherRes] = await Promise.all([
            fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`),
            fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current_weather=true&timezone=auto&forecast_days=1`)
        ]);
        if (!geoRes.ok) throw new Error("Geocoding API failed"); if (!weatherRes.ok) throw new Error("Timezone API failed");
        const geoData = await geoRes.json(); const weatherData = await weatherRes.json();
        setLocationMetadata({ state: geoData.principalSubdivision || geoData.locality || "Unknown", timezone: weatherData.timezone || "Unknown" });
    } catch (e: any) { console.warn("Metadata lookup failed", e); setLocationMetadata({ state: "Error", timezone: "Error" }); } finally { setIsMetadataLoading(false); }
  };

  const handleRunBuffer = async () => { 
      const meters = bufferFeet * 0.3048; 
      if (!meters || meters <= 0) { alert('Enter a buffer greater than 0 feet.'); return; } 
      const sourceLayer = regionLayer.current.getLayers().length > 0 ? regionLayer.current : routeLayer.current; 
      if (sourceLayer.getLayers().length === 0) { alert('Add a route or region first.'); return; } 
      setIsLoading(true); 
      bufferLayer.current.clearLayers(); 
      try { 
          setTimeout(() => { 
              const inputGeoJSON = sourceLayer.toGeoJSON(); 
              const buffered = turf.buffer(inputGeoJSON, meters, { units: 'meters', steps: Math.max(4, arcSteps) }); 
              let finalGeoJSON = buffered; 
              if (simplifyTol > 0) { finalGeoJSON = turf.simplify(buffered, { tolerance: simplifyTol / 111320, highQuality: true }); } 
              const roundCoords = (coords: any): any => typeof coords[0] === 'number' ? [parseFloat(coords[0].toFixed(4)), parseFloat(coords[1].toFixed(4))] : coords.map(roundCoords); 
              if (finalGeoJSON.type === 'FeatureCollection') { finalGeoJSON.features.forEach((f: any) => f.geometry.coordinates = roundCoords(f.geometry.coordinates)); } else { finalGeoJSON.geometry.coordinates = roundCoords(finalGeoJSON.geometry.coordinates); } 
              const layer = L.geoJSON(finalGeoJSON, { style: { color: '#34c759', weight: 2, fillOpacity: 0.18 } }); 
              bufferLayer.current.addLayer(layer); 
              mapInstance.current.fitBounds(bufferLayer.current.getBounds(), { padding: [20, 20] }); 
              setIsLoading(false); 
              updatePreview(); 
              handleLookupMetadata();
          }, 10); 
      } catch (e: any) { alert('Buffer error: ' + e.message); setIsLoading(false); } 
  };
  const parseCsv = (text: string): HbaEvent[] => { const lines = text.trim().split('\n'); if (lines.length < 2) return []; const headers = lines[0].split(',').map(h => h.trim()); return lines.slice(1).map((line, idx) => { const values = line.split(','); const obj = headers.reduce((acc, header, index) => { acc[header] = values[index]?.trim().replace(/"/g, ''); return acc; }, {} as Record<string, any>); let sLat = 0, sLng = 0, sHeading = 0, eLat = 0, eLng = 0, eHeading = 0, sSpeed = 0, eSpeed = 0; if (obj['startCoords']) { const match = obj['startCoords'].match(/POINT\s*\(([-\d.]+)\s+([-\d.]+)\)/); if (match && match.length === 3) { sLng = parseFloat(match[1]); sLat = parseFloat(match[2]); } } if (obj['endCoords']) { const match = obj['endCoords'].match(/POINT\s*\(([-\d.]+)\s+([-\d.]+)\)/); if (match && match.length === 3) { eLng = parseFloat(match[1]); eLat = parseFloat(match[2]); } } if (obj['startHeading']) { sHeading = parseFloat(obj['startHeading']); } if (obj['endHeading']) { eHeading = parseFloat(obj['endHeading']); } if (obj['startSpeed']) sSpeed = parseFloat(obj['startSpeed']); if (obj['endSpeed']) eSpeed = parseFloat(obj['endSpeed']); let timestamp = 0; if (obj['date']) { const parts = obj['date'].split('-'); if (parts.length === 3) { timestamp = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2])).getTime(); } else { timestamp = new Date(obj['date']).getTime(); } } const tMotion = obj['turningMotion'] || obj['Turning Motion'] || obj['TurningMotion']; return { ...obj, id: `row-${idx}`, startLat: sLat, startLng: sLng, startHeadingVal: sHeading, endLat: eLat, endLng: eLng, endHeadingVal: eHeading, startSpeed: sSpeed, endSpeed: eSpeed, timestamp, turningMotion: tMotion } as HbaEvent; }).filter(row => row.startLat !== 0 && row.startLng !== 0); };
  const getArrowIcon = (color: string, heading: number) => { const size = 18; const svg = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg" style="transform: rotate(${heading}deg); display: block;"><path d="M12 2L4.5 20.29C4.2 21 4.9 21.7 5.6 21.4L12 18.5L18.4 21.4C19.1 21.7 19.8 21 19.5 20.29L12 2Z" fill="${color}" stroke="white" stroke-width="1"/></svg>`; return L.divIcon({ className: 'hba-arrow-icon', html: svg, iconSize: [size, size], iconAnchor: [size/2, size/2] }); };
  
  // ... filteredHbaData, hbaStats, speedStats, isFilterDirty ...
  const filteredHbaData = useMemo(() => {
    if (!hbaData) return [];
    const hasDirections = activeDirections.size > 0;
    const hasSelection = selectedEventIds.size > 0;
    const hasDateStart = !!dateRange.start;
    const hasDateEnd = !!dateRange.end;
    const [minStartSpeed, maxStartSpeed] = speedFilters.start;
    const [minEndSpeed, maxEndSpeed] = speedFilters.end;
    const hasStartSpeedFilter = minStartSpeed > 0 || maxStartSpeed < 120;
    const hasEndSpeedFilter = minEndSpeed > 0 || maxEndSpeed < 120;
    const hasTurningMotionFilter = activeTurningMotions.size > 0;
    return hbaData.filter(d => {
        if (hasSelection && !selectedEventIds.has(d.id)) return false;
        const sev = d.severity || 'Unknown';
        if (!activeSeverities.has(sev)) return false;
        if (hasDateStart && d.timestamp < dateRange.start!.getTime()) return false;
        if (hasDateEnd && d.timestamp > dateRange.end!.getTime()) return false;
        if (hasStartSpeedFilter && (d.startSpeed < minStartSpeed || d.startSpeed > maxStartSpeed)) return false;
        if (hasEndSpeedFilter && (d.endSpeed < minEndSpeed || d.endSpeed > maxEndSpeed)) return false;
        if (hasDirections) {
            const heading = pointDisplayMode === 'start' ? d.startHeadingVal : d.endHeadingVal;
            let matched = false;
            for (const dir of activeDirections) {
                let target = 0;
                switch(dir) { case 'N': target = 0; break; case 'NE': target = 45; break; case 'E': target = 90; break; case 'SE': target = 135; break; case 'S': target = 180; break; case 'SW': target = 225; break; case 'W': target = 270; break; case 'NW': target = 315; break; }
                let diff = Math.abs(heading - target);
                if (diff > 180) diff = 360 - diff;
                if (diff <= 23) { matched = true; break; }
            }
            if (!matched) return false;
        }
        if (hasTurningMotionFilter) {
            const motion = d.turningMotion || 'Unknown';
            if (!activeTurningMotions.has(motion)) return false;
        }
        return true;
    });
  }, [hbaData, selectedEventIds, activeSeverities, dateRange, activeDirections, pointDisplayMode, speedFilters, activeTurningMotions]);
  const hbaStats = useMemo(() => { if (!filteredHbaData) return null; const severities = new Set<string>(); const aggregatedData: Record<string, Record<string, number>> = {}; filteredHbaData.forEach(row => { const sev = row.severity || 'Unknown'; severities.add(sev); let key = ''; if (timelineMode === 'weekly') { if (row.date) { const d = new Date(row.date); const utcDate = new Date(d.getTime() + d.getTimezoneOffset() * 60000); const day = utcDate.getDay(); const diff = utcDate.getDate() - day + (day === 0 ? -6 : 1); const monday = new Date(utcDate.setDate(diff)); key = monday.toISOString().split('T')[0]; } } else if (timelineMode === 'monthly') { if (row.date) key = row.date.substring(0, 7); } else if (timelineMode === 'quarterly') { if (row.date) { const d = new Date(row.date); if (!isNaN(d.getTime())) { const q = Math.floor((d.getMonth() + 3) / 3); key = `${d.getFullYear()}-Q${q}`; } } } else if (timelineMode === 'dayOfWeek') { if (row.dayOfWeek) { key = row.dayOfWeek; } else if (row.date) { const d = new Date(row.date); if (!isNaN(d.getTime())) { const utcDate = new Date(d.getTime() + d.getTimezoneOffset() * 60000); key = utcDate.toLocaleDateString('en-US', { weekday: 'long' }); } } } else if (timelineMode === 'hourOfDay') { if (row.hourOfDay !== undefined && row.hourOfDay !== '') { key = String(row.hourOfDay); } } if (key) { if (!aggregatedData[key]) aggregatedData[key] = {}; aggregatedData[key][sev] = (aggregatedData[key][sev] || 0) + 1; } }); let sortedKeys = Object.keys(aggregatedData); if (timelineMode === 'dayOfWeek') { const dayOrder: Record<string, number> = { 'Monday': 1, 'Tuesday': 2, 'Wednesday': 3, 'Thursday': 4, 'Friday': 5, 'Saturday': 6, 'Sunday': 7 }; sortedKeys.sort((a, b) => (dayOrder[a] || 100) - (dayOrder[b] || 100)); } else if (timelineMode === 'hourOfDay') { sortedKeys.sort((a, b) => parseInt(a) - parseInt(b)); } else { sortedKeys.sort(); } const chartData = sortedKeys.map(k => ({ label: k, counts: aggregatedData[k], total: Object.values(aggregatedData[k]).reduce((a, b) => a + b, 0) })); const allSeverities = new Set<string>(); if (hbaData) hbaData.forEach(r => allSeverities.add(r.severity || 'Unknown')); const sortedSeverities = Array.from(allSeverities).sort((a, b) => { const idxA = SEVERITY_ORDER.indexOf(a); const idxB = SEVERITY_ORDER.indexOf(b); if (idxA === -1 && idxB === -1) return a.localeCompare(b); if (idxA === -1) return 1; if (idxB === -1) return -1; return idxA - idxB; }); return { severities: sortedSeverities, chartData }; }, [filteredHbaData, hbaData, timelineMode]);
  const speedStats = useMemo(() => { if (!filteredHbaData) return null; const bins: { label: string, min: number, max: number }[] = []; bins.push({ label: '0', min: -0.001, max: 0.001 }); bins.push({ label: '1-4', min: 0.001, max: 5 }); for(let i=5; i<90; i+=5) { bins.push({ label: `${i}-${i+5}`, min: i, max: i+5 }); } bins.push({ label: '>90', min: 90, max: Infinity }); const startCounts = bins.map(b => ({ label: b.label, counts: {} as Record<string, number>, total: 0 })); const endCounts = bins.map(b => ({ label: b.label, counts: {} as Record<string, number>, total: 0 })); filteredHbaData.forEach(d => { const sev = d.severity || 'Unknown'; const sBinIdx = bins.findIndex(b => d.startSpeed >= b.min && d.startSpeed < b.max); if (sBinIdx !== -1) { startCounts[sBinIdx].counts[sev] = (startCounts[sBinIdx].counts[sev] || 0) + 1; startCounts[sBinIdx].total++; } const eBinIdx = bins.findIndex(b => d.endSpeed >= b.min && d.endSpeed < b.max); if (eBinIdx !== -1) { endCounts[eBinIdx].counts[sev] = (endCounts[eBinIdx].counts[sev] || 0) + 1; endCounts[eBinIdx].total++; } }); return { start: startCounts, end: endCounts }; }, [filteredHbaData]);
  const isFilterDirty = useMemo(() => { if (!hbaStats) return false; const allSeveritiesSelected = hbaStats.severities.every(s => activeSeverities.has(s)) && activeSeverities.size === hbaStats.severities.length; const hasSelection = selectedEventIds.size > 0; const hasDirectionFilter = activeDirections.size > 0; const hasActiveTool = selectionTool !== null; const hasRoutePoints = selectionRouteStops.length > 0; const isVisDirty = visSettings.pointSize !== 1.0 || visSettings.heatRadius !== 5 || visSettings.heatBlur !== 5; const isRampDirty = colorRampIndex !== 0 || isRampReversed; const isPointModeDirty = pointDisplayMode !== 'end'; const isSpeedDirty = speedFilters.start[0] !== 0 || speedFilters.start[1] !== 120 || speedFilters.end[0] !== 0 || speedFilters.end[1] !== 120; const hasDateHistory = dateRangeHistory.length > 0; const hasTurningMotionFilter = activeTurningMotions.size > 0; return !allSeveritiesSelected || hasSelection || hasDirectionFilter || hasActiveTool || hasRoutePoints || isVisDirty || isRampDirty || isPointModeDirty || isSpeedDirty || hasDateHistory || hasTurningMotionFilter; }, [activeSeverities, hbaStats, selectedEventIds, activeDirections, selectionTool, selectionRouteStops, visSettings, colorRampIndex, isRampReversed, pointDisplayMode, speedFilters, dateRangeHistory, activeTurningMotions]);

  const handleResetSelection = () => { if (!hbaStats) return; setActiveSeverities(new Set(hbaStats.severities)); setActiveDirections(new Set()); setSelectedEventIds(new Set()); setSelectionTool(null); setSelectionRouteStops([]); selectionRouteLayer.current?.clearLayers(); setVisSettings({ pointSize: 1.0, heatRadius: 5, heatBlur: 5 }); setColorRampIndex(0); setIsRampReversed(false); setPointDisplayMode('end'); setSpeedFilters({ start: [0, 120], end: [0, 120] }); setActiveTurningMotions(new Set()); if (dateRangeHistory.length > 0) { setDateRangeHistory([]); if (dataDateExtent) { setDateRange({ start: dataDateExtent.min, end: dataDateExtent.max }); } } if (mapInstance.current) { const z = mapInstance.current.getZoom(); if (z >= 15) { setVisMode('points'); } else { setVisMode('heatmap'); } } };
  const toggleTurningMotion = (motion: string) => { const next = new Set(activeTurningMotions); if (next.has(motion)) next.delete(motion); else next.add(motion); setActiveTurningMotions(next); };

  useEffect(() => {
    if (!mapRef.current || mapInstance.current) return;
    mapInstance.current = L.map(mapRef.current, { zoomControl: false }).setView([37.7749, -122.4194], 12);
    L.control.zoom({ position: 'bottomright' }).addTo(mapInstance.current);
    // Esri's public World Dark Gray Canvas services avoid CARTO's retired/API-gated tiles.
    const darkBase = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Tiles © Esri — Sources: Esri, HERE, Garmin, FAO, NOAA, USGS, © OpenStreetMap contributors', maxNativeZoom: 16, maxZoom: 20
    });
    const darkLabels = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {
      maxNativeZoom: 16, maxZoom: 20, pane: 'shadowPane'
    });
    themeLayers.current.dark = L.layerGroup([darkBase, darkLabels]).addTo(mapInstance.current);
    themeLayers.current.light = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap', maxZoom: 19 });
    const satelliteBase = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { attribution: 'Tiles &copy; Esri', maxZoom: 19 });
    const satelliteLabels = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Labels © Esri', maxZoom: 19, pane: 'shadowPane'
    });
    themeLayers.current.satellite = L.layerGroup([satelliteBase, satelliteLabels]);
    routeLayer.current = L.featureGroup().addTo(mapInstance.current);
    regionLayer.current = L.featureGroup().addTo(mapInstance.current);
    bufferLayer.current = L.featureGroup().addTo(mapInstance.current);
    hbaLayer.current = L.featureGroup().addTo(mapInstance.current);
    drawnItems.current = L.featureGroup().addTo(mapInstance.current);
    selectionRouteLayer.current = L.featureGroup().addTo(mapInstance.current);
    drawControl.current = new L.Control.Draw({ edit: { featureGroup: drawnItems.current }, draw: { polyline: false, rectangle: false, circle: false, marker: false, circlemarker: false, polygon: { showArea: true } } });
    mapInstance.current.on('zoomend', () => { const z = mapInstance.current.getZoom(); const prev = lastZoom.current; if (prev < 15 && z >= 15) { setVisMode('points'); } else if (prev >= 15 && z < 15) { setVisMode('heatmap'); } lastZoom.current = z; });
    refreshProjects();
  }, []);
  useEffect(() => { if (mapInstance.current) { setTimeout(() => { mapInstance.current.invalidateSize(); }, 300); } }, [isSidebarOpen, sidebarWidth]);
  const buildSelectionRoute = useCallback(async (latlngs: any[]) => { const requestId = ++selectionRouteRequestId.current; selectionRouteLayer.current.clearLayers(); latlngs.forEach((ll, idx) => { const icon = L.divIcon({ className: 'stop-label', html: `<div>${idx + 1}</div>`, iconSize: [24, 24] }); const marker = L.marker(ll, { icon, draggable: true }).addTo(selectionRouteLayer.current); marker.on('dragend', (e: any) => { const newPos = e.target.getLatLng(); setSelectionRouteStops(prev => { const next = [...prev]; next[idx] = newPos; buildSelectionRoute(next); return next; }); }); }); if (latlngs.length < 2) return; setIsRouteSelectionLoading(true); try { const geom = await fetchOSRMRoute(latlngs); if (requestId !== selectionRouteRequestId.current) return; const layer = L.geoJSON({ type: 'Feature', properties: {}, geometry: geom }, { style: { color: '#5ac8fa', weight: 3 } }); selectionRouteLayer.current.addLayer(layer); selectionRouteLayer.current.eachLayer((l: any) => { if (l instanceof L.Marker) l.bringToFront(); }); } catch (e) { if (requestId !== selectionRouteRequestId.current) return; const layer = L.polyline(latlngs, { color: '#5ac8fa', weight: 3, dashArray: '5, 5' }); selectionRouteLayer.current.addLayer(layer); } finally { if (requestId === selectionRouteRequestId.current) setIsRouteSelectionLoading(false); } }, []);
  const handleApplyRouteSelection = async () => { if (selectionRouteLayer.current.getLayers().length === 0) return; setIsRouteSelectionLoading(true); try { let routeGeoJSON = selectionRouteLayer.current.toGeoJSON(); if (routeGeoJSON.type === 'FeatureCollection') { const lineString = routeGeoJSON.features.find((f: any) => f.geometry.type === 'LineString'); if (lineString) routeGeoJSON = lineString; } const meters = routeBufferFeet * 0.3048; const buffered = turf.buffer(routeGeoJSON, meters, { units: 'meters' }); selectionRouteLayer.current.clearLayers(); L.geoJSON(buffered, { style: { color: '#34c759', weight: 1, fillOpacity: 0.2 } }).addTo(selectionRouteLayer.current); const newSelection = new Set<string>(); if (hbaData) { hbaData.forEach(row => { const lat = pointDisplayMode === 'start' ? row.startLat : row.endLat; const lng = pointDisplayMode === 'start' ? row.startLng : row.endLng; const pt = turf.point([lng, lat]); if (turf.booleanPointInPolygon(pt, buffered)) { newSelection.add(row.id); } }); } setSelectedEventIds(newSelection); setSelectionTool(null); setTimeout(() => { selectionRouteLayer.current.clearLayers(); setSelectionRouteStops([]); }, 1500); } catch (e) { console.error(e); alert("Failed to compute route selection."); } finally { setIsRouteSelectionLoading(false); } };
  const handleClearRoutePoints = () => { setSelectionRouteStops([]); selectionRouteLayer.current.clearLayers(); };
  const refreshProjects = async () => { try { const list = await getProjectsMetadata(); setRecentProjects(list); } catch (e) { console.error("Failed to load projects:", e); } };
  const loadDataIntoApp = (data: HbaEvent[], rawCsv: string | null, statusMsg: string) => { setHbaRawCsv(rawCsv); setHbaData(data); if (data.length === 0) { setHbaStatus({ type: 'error', message: 'Loaded data is empty.' }); } else { setHbaStatus({ type: 'success', message: statusMsg }); const timestamps = data.map(d => d.timestamp).filter(t => t > 0); if (timestamps.length > 0) { const min = new Date(Math.min(...timestamps)); const max = new Date(Math.max(...timestamps)); setDateRange({ start: min, end: max }); setDataDateExtent({ min, max }); } else { setDateRange({ start: null, end: null }); setDataDateExtent(null); } const sevs = new Set(data.map(d => d.severity || 'Unknown')); setActiveSeverities(sevs); setSelectedEventIds(new Set()); setActiveDirections(new Set()); setSelectionTool(null); setSelectionRouteStops([]); setRenderProgress(0); setShowHbaVisuals(true); setPointDisplayMode('end'); setShouldFitBounds(true); if (mapInstance.current && mapInstance.current.getZoom() < 15) { setVisMode('heatmap'); } } };
  const handleLoadRecentProject = async (id: string, source: 'local' | 'cloud') => { setHbaStatus({ type: 'success', message: 'Loading project...' }); try { const content = await getProjectContent(id, source); if (!content) throw new Error("Project content not found"); const data = parseCsv(content); loadDataIntoApp(data, content, `Successfully loaded ${data.length} events.`); } catch (e: any) { setHbaStatus({ type: 'error', message: 'Failed to load project: ' + e.message }); } };
  const handleStartRename = (e: React.MouseEvent, id: string, currentName: string) => { e.preventDefault(); e.stopPropagation(); setProjectMenuOpenId(null); setEditingProjectId(id); setEditingName(currentName); };
  const handleSaveRename = async (e: React.MouseEvent | React.KeyboardEvent, id: string, source: 'cloud' | 'local') => { e.preventDefault(); e.stopPropagation(); if (editingName.trim()) { try { await updateProjectName(id, editingName.trim(), source); await refreshProjects(); } catch (err) { console.error("Failed to update name:", err); } } setEditingProjectId(null); setEditingName(''); };
  const handleCancelRename = (e?: React.MouseEvent | React.KeyboardEvent) => { if (e) { e.preventDefault(); e.stopPropagation(); } setEditingProjectId(null); setEditingName(''); };
  const handleDownloadProject = async (e: React.MouseEvent, id: string, name: string, source: 'cloud' | 'local') => { e.stopPropagation(); try { const content = await getProjectContent(id, source); if (!content) return; const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name.endsWith('.csv') ? name : `${name}.csv`; document.body.appendChild(a); a.click(); document.body.removeChild(a); setTimeout(() => URL.revokeObjectURL(a.href), 100); } catch (err) { console.error(err); alert("Failed to download project"); } setProjectMenuOpenId(null); };
  const handleLoadSampleData = async () => { setIsHbaLoading(true); setHbaStatus(null); setHbaData(null); setHbaRawCsv(null); setShowHbaVisuals(false); try { const response = await fetch('https://gist.githubusercontent.com/hunterirvin/e949449486199a63390523071584a2c1/raw/gistfile1.txt'); if (!response.ok) throw new Error('Failed to fetch sample data'); const text = await response.text(); const data = parseCsv(text); loadDataIntoApp(data, text, `Successfully loaded ${data.length} sample events.`); } catch (e: any) { setHbaStatus({ type: 'error', message: `Sample load error: ${e.message}` }); } finally { setIsHbaLoading(false); } };
  
  const handlePublishProject = async (e: React.MouseEvent, id: string) => {
      e.stopPropagation();
      setPublishingIds(prev => new Set(prev).add(id));
      setPublishErrors(prev => { const n = new Map(prev); n.delete(id); return n; });
      try {
          await publishProject(id);
          await refreshProjects();
      } catch (err: any) {
          setPublishErrors(prev => new Map(prev).set(id, err.message || "Failed"));
      } finally {
          setPublishingIds(prev => { const n = new Set(prev); n.delete(id); return n; });
      }
  };

  const handleRemoveProject = async (e: React.MouseEvent, id: string) => {
      e.stopPropagation();
      // Optimistic close menu
      setProjectMenuOpenId(null);
      if (!window.confirm("Are you sure you want to delete this shared file?")) return;
      try {
          await deleteProject(id);
          await refreshProjects();
      } catch (err) {
          console.error("Failed to delete project:", err);
          alert("Failed to delete project. Check console for details.");
      }
  };

  useEffect(() => {
    // ... map listeners ...
    if (!mapInstance.current) return;
    mapInstance.current.off('click');
    mapInstance.current.off(L.Draw.Event.CREATED);
    mapInstance.current.on('click', (e: any) => { if (showHbaVisuals) { if (selectionTool === 'route') { const newStops = [...selectionRouteStops, e.latlng]; setSelectionRouteStops(newStops); buildSelectionRoute(newStops); } return; } if (workflow === 'manual' && manualStops.current.length < 10) { const idx = manualStops.current.length + 1; const icon = L.divIcon({ className: 'stop-label', html: `<div>${idx}</div>`, iconSize: [24, 24] }); const m = L.marker(e.latlng, { draggable: true, icon }).addTo(mapInstance.current); m.on('dragend', () => { const latlngs = manualStops.current.map(marker => marker.getLatLng()); buildRoute(latlngs, true); }); manualStops.current.push(m); const latlngs = manualStops.current.map(marker => marker.getLatLng()); buildRoute(latlngs, true); } });
    mapInstance.current.on(L.Draw.Event.CREATED, (e: any) => { const layer = e.layer; const type = e.layerType; if (showHbaVisuals && selectionTool && hbaData) { const newSelection = new Set<string>(); if (type === 'rectangle') { const bounds = layer.getBounds(); hbaData.forEach(row => { const lat = pointDisplayMode === 'start' ? row.startLat : row.endLat; const lng = pointDisplayMode === 'start' ? row.startLng : row.endLng; if (bounds.contains([lat, lng])) { newSelection.add(row.id); } }); } else if (type === 'polygon') { const polyGeoJSON = layer.toGeoJSON(); hbaData.forEach(row => { const lat = pointDisplayMode === 'start' ? row.startLat : row.endLat; const lng = pointDisplayMode === 'start' ? row.startLng : row.endLng; const pt = turf.point([lng, lat]); if (turf.booleanPointInPolygon(pt, polyGeoJSON)) { newSelection.add(row.id); } }); } setSelectedEventIds(newSelection); setSelectionTool(null); return; } if (workflow === 'regions' && regionMode === 'draw' && !showHbaVisuals) { clearAllLayers(); drawnItems.current.addLayer(layer); regionLayer.current.addLayer(L.geoJSON(layer.toGeoJSON(), {style:{color:'#9b87f5', weight:2, fillOpacity:0.15}})); mapInstance.current.fitBounds(regionLayer.current.getBounds(), { padding: [20, 20] }); updatePreview(); } });
    return () => { mapInstance.current.off('click'); mapInstance.current.off(L.Draw.Event.CREATED); };
  }, [workflow, regionMode, showHbaVisuals, selectionTool, selectionRouteStops, hbaData, clearAllLayers, updatePreview, buildRoute, buildSelectionRoute, pointDisplayMode]);
  // ... effects for map render ...
  useEffect(() => { if (!mapInstance.current) return; if (selectionDrawerRef.current) { selectionDrawerRef.current.disable(); selectionDrawerRef.current = null; } if (showHbaVisuals) { const options = { shapeOptions: { stroke: true, color: '#34c759', weight: 2, opacity: 0.8, fill: true, fillColor: '#34c759', fillOpacity: 0.1 }, showArea: false }; if (selectionTool === 'box') { selectionDrawerRef.current = new L.Draw.Rectangle(mapInstance.current, options); selectionDrawerRef.current.enable(); } else if (selectionTool === 'lasso') { selectionDrawerRef.current = new L.Draw.Polygon(mapInstance.current, { ...options, allowIntersection: false, drawError: { color: '#e1e100', timeout: 1000 } }); selectionDrawerRef.current.enable(); } } }, [showHbaVisuals, selectionTool]);
  useEffect(() => { if (!mapInstance.current) return; Object.values(themeLayers.current).forEach((layer: any) => mapInstance.current.removeLayer(layer)); if (themeLayers.current[mapTheme]) { mapInstance.current.addLayer(themeLayers.current[mapTheme]); } }, [mapTheme]);
  useEffect(() => { if (workflow === 'regions' && regionMode === 'draw' && !showHbaVisuals) { mapInstance.current?.addControl(drawControl.current); new L.Draw.Polygon(mapInstance.current, drawControl.current.options.draw.polygon).enable(); } else { mapInstance.current?.removeControl(drawControl.current); } }, [workflow, regionMode, showHbaVisuals]);
  useEffect(() => { if (renderAbortController.current) { renderAbortController.current.abort(); } if (!hbaLayer.current || !mapInstance.current) return; if (selectionTool === 'route') { hbaLayer.current.clearLayers(); return; } if (!showHbaVisuals || !hbaData) { hbaLayer.current.clearLayers(); return; } const dataToRender = filteredHbaData; const controller = new AbortController(); renderAbortController.current = controller; const isSelectionActive = selectedEventIds.size > 0; setIsRendering(true); setRenderProgress(0); hbaLayer.current.clearLayers(); if (visMode === 'heatmap') { const heatPoints = dataToRender.map(d => { const lat = pointDisplayMode === 'start' ? d.startLat : d.endLat; const lng = pointDisplayMode === 'start' ? d.startLng : d.endLng; return [lat, lng, 1]; }).filter(pt => pt[0] !== 0 && pt[1] !== 0); if ((L as any).heatLayer) { let gradient: Record<number, string> = {}; const ramp = COLOR_RAMPS[colorRampIndex]; const colors = isRampReversed ? [...ramp.colors].reverse() : ramp.colors; gradient = { 0.0: colors[0], 0.2: colors[1], 0.4: colors[2], 0.6: colors[3], 0.8: colors[4], 1.0: colors[5] }; (L as any).heatLayer(heatPoints, { radius: visSettings.heatRadius, blur: visSettings.heatBlur, gradient: gradient }).addTo(hbaLayer.current); } setRenderProgress(100); setIsRendering(false); if (shouldFitBounds && dataToRender.length > 0) { const bounds = L.latLngBounds(dataToRender.map(d => [pointDisplayMode === 'start' ? d.startLat : d.endLat, pointDisplayMode === 'start' ? d.startLng : d.endLng])); if (bounds.isValid()) { mapInstance.current.fitBounds(bounds, { padding: [50, 50] }); } setShouldFitBounds(false); } return; } const canvasRenderer = L.canvas({ padding: 0.5 }); const CHUNK_SIZE = 500; let index = 0; const renderChunk = () => { if (controller.signal.aborted) return; const chunkEnd = Math.min(index + CHUNK_SIZE, dataToRender.length); for (let i = index; i < chunkEnd; i++) { const row = dataToRender[i]; const sev = row.severity || 'Unknown'; const color = activeColorMap[sev] || '#6c757d'; const lat = pointDisplayMode === 'start' ? row.startLat : row.endLat; const lng = pointDisplayMode === 'start' ? row.startLng : row.endLng; const heading = pointDisplayMode === 'start' ? row.startHeadingVal : row.endHeadingVal; if (lat === 0 && lng === 0) continue; let marker; if (isSelectionActive) { marker = L.marker([lat, lng], { icon: getArrowIcon(color, heading), opacity: 1.0, zIndexOffset: 1000 }); } else { marker = L.circleMarker([lat, lng], { renderer: canvasRenderer, radius: 3 * visSettings.pointSize, stroke: false, fillColor: color, fillOpacity: 0.8, interactive: true }); } marker.bindTooltip(`Severity: ${sev}<br/>Date: ${row.date}<br/>Heading: ${heading}°<br/>Start Speed: ${row.startSpeed}<br/>End Speed: ${row.endSpeed}`, { direction: 'top' }); hbaLayer.current.addLayer(marker); } index = chunkEnd; const progress = dataToRender.length > 0 ? Math.round((index / dataToRender.length) * 100) : 100; setRenderProgress(progress); if (index < dataToRender.length) { requestAnimationFrame(renderChunk); } else { setIsRendering(false); if (shouldFitBounds && hbaLayer.current.getLayers().length > 0) { mapInstance.current.fitBounds(hbaLayer.current.getBounds(), { padding: [50, 50] }); setShouldFitBounds(false); } } }; requestAnimationFrame(renderChunk); }, [showHbaVisuals, filteredHbaData, activeColorMap, pointDisplayMode, visMode, visSettings, shouldFitBounds, selectionTool, selectedEventIds.size, colorRampIndex, isRampReversed]); 
  useEffect(() => { updatePreview(); }, [outputFormat, updatePreview]);
  const handleParseUrl = () => { try { const url = new URL(urlInput); const parts = url.pathname.split('/').filter(Boolean); const coords = []; if (parts[0] === 'maps' && parts[1] === 'dir') { for (let i = 2; i < parts.length; i++) { const seg = decodeURIComponent(parts[i]); if (/^\-?\d+\.\d+,\-?\d+\.\d+$/.test(seg)) { const [lat, lng] = seg.split(',').map(Number); coords.push(L.latLng(lat, lng)); } } } if (coords.length < 2) { alert('Could not find at least two coordinates in the URL.'); return; } buildRoute(coords); } catch (e) { alert('Invalid URL or could not parse coordinates.'); } };
  const handleFindRegion = useCallback(async (query: string) => { if (!query) return; setIsLoading(true); try { const url = `https://nominatim.openstreetmap.org/search?format=json&polygon_geojson=1&q=${encodeURIComponent(query)}`; const res = await fetch(url); if (!res.ok) throw new Error('Geocoder network error'); const results = await res.json(); const polygonResult = results.find((it: any) => it.geojson && (it.geojson.type === 'Polygon' || it.geojson.type === 'MultiPolygon')); if (!polygonResult) throw new Error('No polygon found for this region.'); clearAllLayers(); const layer = L.geoJSON(polygonResult.geojson, { style: { color: '#9b87f5', weight: 2, fillOpacity: 0.15 } }); regionLayer.current.addLayer(layer); mapInstance.current.fitBounds(regionLayer.current.getBounds(), { padding: [20, 20] }); updatePreview(); } catch (e: any) { alert(e.message); } finally { setIsLoading(false); } }, [clearAllLayers, updatePreview]);
  const handleDownload = async () => { const geoJSON = getActiveGeometryGeoJSON(); if (!geoJSON) { alert('Nothing to download.'); return; } const downloadFile = (filename: string, content: string | Blob, type: string) => { const blob = content instanceof Blob ? content : new Blob([content], { type }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); document.body.removeChild(a); setTimeout(() => URL.revokeObjectURL(a.href), 100); }; if (outputFormat === 'geojson') { downloadFile('zone-widget.geojson', previewContent, 'application/json'); } else if (outputFormat === 'wkt' || outputFormat === 'kml') { downloadFile(`zone-widget.${outputFormat}`, previewContent, 'text/plain'); } else if (outputFormat === 'shp') { try { const ok = await ensureShpWrite(); if (!ok) throw new Error('Shapefile library not loaded.'); const collection = geoJSON.type === 'FeatureCollection' ? geoJSON : { type: 'FeatureCollection', features: [geoJSON] }; window.shpwrite.download(collection, { file: 'zone-widget' }); } catch (e: any) { alert(`Shapefile export failed: ${e.message}`); } } };
  const handleNavigateToExplore = () => { setHbaStatus(null); setHbaData(null); setHbaRawCsv(null); setAppMode('explore'); setShowHbaVisuals(false); clearAllLayers(); };
  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => { const file = event.target.files?.[0]; if (!file) return; setIsHbaLoading(true); setHbaStatus(null); setHbaData(null); setHbaRawCsv(null); setShowHbaVisuals(false); const reader = new FileReader(); reader.onload = async (e) => { try { const text = e.target?.result as string; if (!text) throw new Error("File is empty."); const data = parseCsv(text); try { await saveLocalProject(file.name, text); refreshProjects(); } catch (storageErr) { console.warn("Failed to save project to history", storageErr); } loadDataIntoApp(data, text, `Successfully loaded ${data.length} events.`); } catch (err: any) { setHbaStatus({ type: 'error', message: `Failed to process file: ${err.message}` }); } finally { setIsHbaLoading(false); } }; reader.onerror = () => { setHbaStatus({ type: 'error', message: 'Failed to read the file.' }); setIsHbaLoading(false); }; reader.readAsText(file); event.target.value = ''; };
  const handleBackToLanding = () => { setAppMode('landing'); setHbaData(null); setHbaRawCsv(null); setHbaStatus(null); setShowHbaVisuals(false); setSelectedEventIds(new Set()); setActiveDirections(new Set()); setSelectionTool(null); setSelectionRouteStops([]); hbaLayer.current?.clearLayers(); setRenderProgress(0); setDateRange({ start: null, end: null }); setDataDateExtent(null); };
  const toggleSeverity = (sev: string) => { const next = new Set(activeSeverities); if (next.has(sev)) next.delete(sev); else next.add(sev); setActiveSeverities(next); };
  const toggleDirection = (dir: string) => { const next = new Set(activeDirections); if (next.has(dir)) next.delete(dir); else next.add(dir); setActiveDirections(next); };
  useEffect(() => { if (regionQuery.length < 3) { setRegionSuggestions([]); return; } const controller = new AbortController(); const handler = setTimeout(async () => { try { const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(regionQuery)}&addressdetails=0&limit=5`; const res = await fetch(url, { signal: controller.signal }); if (!res.ok) return; const data = await res.json(); if (!controller.signal.aborted) setRegionSuggestions(data); } catch (e: any) { if (e.name !== 'AbortError') console.warn("Suggestion fetch failed:", e); } }, 300); return () => { clearTimeout(handler); controller.abort(); }; }, [regionQuery]);

  // ... Sidebar Render functions ...
  const SidebarCollapseButton = () => (
      <button onClick={() => setIsSidebarOpen(false)} className="text-[#aab0bb] hover:text-white p-1 ml-auto" title="Collapse Sidebar">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6"></polyline></svg>
      </button>
  );

  const renderLandingSidebar = () => (
      <>
        <div className="p-4 flex items-center justify-between" style={{ borderBottom: `1px solid ${THEME.border}` }}>
            <span className="font-semibold text-[#e6e9ef]">Menu</span>
            <SidebarCollapseButton />
        </div>
        <div className="p-4 space-y-3 mt-4">
            <button onClick={() => { setAppMode('get'); setShowHbaVisuals(false); }} className={`w-full block text-center rounded-md py-3 px-3 font-bold transition-colors shadow-lg hover:shadow-[0_0_15px_rgba(243,198,72,0.3)]`} style={{ backgroundColor: THEME.primary, color: THEME.primaryText }}>Create Analysis</button>
            <button onClick={handleNavigateToExplore} className={`w-full block text-center rounded-md py-3 px-3 font-bold transition-colors shadow-lg hover:shadow-[0_0_15px_rgba(243,198,72,0.3)]`} style={{ backgroundColor: THEME.primary, color: THEME.primaryText }}>Visualize</button>
        </div>
      </>
  );

  const renderGetHbaSidebar = () => (
    <>
      {/* ... Content same as before ... */}
      <div className="p-4 flex items-center justify-between" style={{ borderBottom: `1px solid ${THEME.border}` }}>
         <div className="flex items-center gap-3"> <button onClick={handleBackToLanding} className="text-sm text-[#aab0bb] hover:text-white transition-colors"> &larr; Back </button> <h1 className="text-base font-semibold text-[#F3C648]">Create Analysis</h1> </div>
         <SidebarCollapseButton />
      </div>
      <div className="p-4" style={{ borderBottom: `1px solid ${THEME.border}` }}>
        <div className="flex justify-between items-center mb-1.5 relative"> <label className="block font-semibold">Input Mode</label> <div className="relative"> <button onClick={() => setIsInputMenuOpen(!isInputMenuOpen)} className="text-[#aab0bb] hover:text-white p-1"> <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="3" y1="12" x2="21" y2="12"></line><line x1="3" y1="6" x2="21" y2="6"></line><line x1="3" y1="18" x2="21" y2="18"></line></svg> </button> {isInputMenuOpen && ( <div className="absolute right-0 top-full mt-1 shadow-xl rounded z-[50] w-40" style={{ backgroundColor: THEME.panelBg, border: `1px solid ${THEME.border}` }}> <button onClick={() => { setWorkflow('url'); setAppMode('get'); setIsInputMenuOpen(false); }} className="block w-full text-left px-4 py-2 text-xs hover:bg-[#333] text-[#e6e9ef]"> Google Maps URL </button> </div> )} </div> </div>
        <div className="flex gap-1.5">
            <label className={`block p-2 border rounded-md text-center cursor-pointer text-xs flex-1 transition-colors ${workflow === 'manual' ? 'border-[#F3C648] text-[#e6e9ef] bg-[#333]' : 'text-[#aab0bb] hover:border-[#F3C648]'}`} style={workflow !== 'manual' ? { backgroundColor: THEME.inputBg, borderColor: THEME.border } : {}}> <input type="radio" name="workflow" value="manual" checked={workflow === 'manual'} onChange={(e) => setWorkflow(e.target.value as Workflow)} className="hidden" /> Create Route </label> 
            <label className={`block p-2 border rounded-md text-center cursor-pointer text-xs flex-1 transition-colors ${workflow === 'regions' ? 'border-[#F3C648] text-[#e6e9ef] bg-[#333]' : 'text-[#aab0bb] hover:border-[#F3C648]'}`} style={workflow !== 'regions' ? { backgroundColor: THEME.inputBg, borderColor: THEME.border } : {}}> <input type="radio" name="workflow" value="regions" checked={workflow === 'regions'} onChange={(e) => setWorkflow(e.target.value as Workflow)} className="hidden" /> Regions </label> 
        </div>
      </div>
      <div className="p-4" style={{ borderBottom: `1px solid ${THEME.border}` }}>
        {workflow === 'url' && ( <div> <label className="block font-semibold mb-1.5">Google Maps Directions URL</label> <div className="flex gap-2 items-center"> <input value={urlInput} onChange={e => setUrlInput(e.target.value)} type="text" placeholder="Paste a directions URL..." className="flex-1 rounded-md py-2 px-2.5 focus:border-[#F3C648] outline-none" style={{ backgroundColor: THEME.elementBg, color: THEME.textMain, border: `1px solid ${THEME.border}` }} /> <button onClick={handleParseUrl} className="rounded-md py-2 px-3 hover:bg-[#404040]" style={{ backgroundColor: THEME.inputBg, color: THEME.textMain, border: `1px solid ${THEME.border}` }}>Parse</button> </div> <p className="text-xs text-[#aab0bb] mt-2">Paste a full `/dir/...` URL. Short links may not work.</p> </div> )}
        {workflow === 'manual' && ( <div> <div className="flex items-center justify-between gap-3"> <p className="font-bold text-xs text-[#aab0bb]">Click on the map to add stops.</p> <button onClick={clearAllLayers} className="bg-[#2a0f14] border border-[#4a1e26] text-[#ffb3b3] rounded-md py-1 px-3 text-xs hover:bg-[#4a1e26]">Clear</button> </div> <p className="text-xs text-[#aab0bb] mt-1">Max 10 stops. Drag markers to adjust.</p> </div> )}
        {workflow === 'regions' && ( <div> <div className="flex gap-4 mb-2"> <label className="flex items-center gap-1.5 text-xs"><input type="radio" name="regionMode" value="find" checked={regionMode === 'find'} onChange={e => setRegionMode(e.target.value as RegionMode)} /> Find Region</label> <label className="flex items-center gap-1.5 text-xs"><input type="radio" name="regionMode" value="draw" checked={regionMode === 'draw'} onChange={e => setRegionMode(e.target.value as RegionMode)} /> Draw Region</label> </div> {regionMode === 'find' ? ( <div> <label className="block font-semibold mb-1.5 text-xs">Find by Name or ZIP (US)</label> <div className="flex gap-2"> <input type="text" list="region-suggest" value={regionQuery} onChange={e => setRegionQuery(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleFindRegion(regionQuery)} placeholder="e.g., San Francisco, 94103" className="flex-1 rounded-md py-2 px-2.5 focus:border-[#F3C648] outline-none" style={{ backgroundColor: THEME.elementBg, color: THEME.textMain, border: `1px solid ${THEME.border}` }} /> <datalist id="region-suggest">{regionSuggestions.map(s => <option key={s.place_id} value={s.display_name} />)}</datalist> <button onClick={() => handleFindRegion(regionQuery)} className="rounded-md py-2 px-3 hover:bg-[#404040]" style={{ backgroundColor: THEME.inputBg, color: THEME.textMain, border: `1px solid ${THEME.border}` }}>Find</button> </div> </div> ) : ( <div> <p className="text-xs text-[#aab0bb]"><b>Drawing mode is active.</b> Click map to add points; click first point to finish. Use <b>Clear</b> to remove.</p> <button onClick={clearAllLayers} className="mt-2 bg-[#2a0f14] border border-[#4a1e26] text-[#ffb3b3] rounded-md py-1 px-3 text-xs hover:bg-[#4a1e26]">Clear</button> </div> )} </div> )}
      </div>
      <div className="p-4 space-y-2" style={{ borderBottom: `1px solid ${THEME.border}` }}>
          <div className="flex items-center gap-2"> <label className="font-semibold" htmlFor="bufferFeet">Buffer (ft)</label> <input id="bufferFeet" type="number" value={bufferFeet} onChange={e => setBufferFeet(Number(e.target.value))} min="0" step="1" className="w-24 rounded-md py-2 px-2.5 focus:border-[#F3C648] outline-none" style={{ backgroundColor: THEME.elementBg, color: THEME.textMain, border: `1px solid ${THEME.border}` }} /> <button onClick={handleRunBuffer} className="rounded-md py-2 px-3 font-semibold transition-colors" style={{ backgroundColor: THEME.primary, color: THEME.primaryText }}>Buffer</button> </div> {isLoading && <p className="text-xs text-[#aab0bb]">⏳ Working... Please wait.</p>}
          <details className="text-xs text-[#aab0bb]"> <summary className="cursor-pointer">Advanced</summary> <div className="mt-2 space-y-2 p-2 rounded-lg" style={{ backgroundColor: THEME.inputBg, border: `1px solid ${THEME.border}` }}> <div className="flex items-center gap-2"><label htmlFor="arcSteps">Arc steps</label><input id="arcSteps" type="number" value={arcSteps} onChange={e => setArcSteps(Number(e.target.value))} min="4" step="1" className="w-20 rounded-md py-1 px-2 focus:border-[#F3C648] outline-none" style={{ backgroundColor: THEME.elementBg, color: THEME.textMain, border: `1px solid ${THEME.border}` }}/></div> <div className="flex items-center gap-2"><label htmlFor="simplifyTol">Simplify (m)</label><input id="simplifyTol" type="number" value={simplifyTol} onChange={e => setSimplifyTol(Number(e.target.value))} min="0" step="0.5" className="w-20 rounded-md py-1 px-2 focus:border-[#F3C648] outline-none" style={{ backgroundColor: THEME.elementBg, color: THEME.textMain, border: `1px solid ${THEME.border}` }}/></div> </div> </details>
      </div>
      <div className="p-4 flex-grow flex flex-col">
          <label className="block font-semibold mb-1.5 text-xs">API Parameters</label> <p className="text-[10px] text-[#aab0bb] mb-3">Input parameters for Hard Braking + Acceleration API</p>
          <div className="flex gap-1.5 mb-2"> {(['wkt', 'geojson', 'kml', 'shp'] as OutputFormat[]).map(f => ( <label key={f} className={`block p-2 border rounded-md text-center cursor-pointer text-xs flex-1 transition-colors ${outputFormat === f ? 'border-[#F3C648] text-[#e6e9ef] bg-[#333]' : 'text-[#aab0bb] hover:border-[#F3C648]'}`} style={outputFormat !== f ? { backgroundColor: THEME.inputBg, borderColor: THEME.border } : {}}> <input type="radio" name="fmt" value={f} checked={outputFormat === f} onChange={e => setOutputFormat(e.target.value as OutputFormat)} className="hidden"/> {f.toUpperCase()} </label> ))} </div>
          
          <div className="mb-4 pt-2" style={{ borderTop: `1px solid ${THEME.border}` }}>
            <div className="flex justify-between items-center mb-2">
                <div className="flex items-center gap-2">
                    <label className="block font-semibold text-xs">State & Timezone</label>
                    {isMetadataLoading && <span className="text-[10px] text-[#F3C648] animate-pulse">Scanning...</span>}
                </div>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2 rounded border" style={{ backgroundColor: THEME.elementBg, borderColor: THEME.border }}>
                    <div className="text-[#aab0bb] text-[10px] uppercase mb-0.5">State</div>
                    <div className="font-mono font-medium truncate" title={locationMetadata?.state || ''}>{locationMetadata?.state || '—'}</div>
                </div>
                <div className="p-2 rounded border" style={{ backgroundColor: THEME.elementBg, borderColor: THEME.border }}>
                    <div className="text-[#aab0bb] text-[10px] uppercase mb-0.5">Timezone</div>
                    <div className="font-mono font-medium truncate" title={locationMetadata?.timezone || ''}>{locationMetadata?.timezone || '—'}</div>
                </div>
            </div>
          </div>

          <label className="block font-semibold mb-1.5 text-xs">Preview</label> <pre className="flex-grow rounded-md p-2 text-xs whitespace-pre-wrap overflow-auto min-h-[120px] max-h-72" style={{ backgroundColor: '#0a0f19', color: '#cde', border: `1px solid ${THEME.border}` }}>{previewContent}</pre> <div className="mt-2"> <button onClick={handleDownload} className="w-full rounded-md py-2 px-3 hover:bg-[#404040]" style={{ backgroundColor: THEME.inputBg, color: THEME.textMain, border: `1px solid ${THEME.border}` }}>Download</button> </div>
      </div>
    </>
  );

  const ProjectList: React.FC<{ projects: ProjectMetadata[], title: string, isLocal?: boolean }> = ({ projects, title, isLocal }) => {
    if (projects.length === 0) return null;
    return (
      <div className="mb-4">
        <div className="p-4 pb-2" style={{ borderBottom: `1px solid ${THEME.border}` }}> <h3 className="text-sm font-semibold text-[#aab0bb]">{title}</h3> </div>
        <div className="p-2 space-y-1">
            <table className="w-full border-collapse text-xs"> <tbody> {projects.map(proj => ( <tr key={`${proj.source}-${proj.id}`} className="border-b last:border-0 hover:bg-[#333] cursor-pointer group relative" style={{ borderColor: THEME.border }} onClick={() => !editingProjectId && handleLoadRecentProject(proj.id, proj.source)}> 
                <td className="py-1 px-2 align-middle font-medium text-[#e6e9ef] max-w-[140px]" title={proj.name}> 
                    {editingProjectId === proj.id ? ( 
                        <div className="flex items-center gap-2" onClick={e => e.stopPropagation()}> 
                            <input type="text" value={editingName} onChange={e => setEditingName(e.target.value)} className="rounded px-1 py-0.5 text-xs text-[#e6e9ef] w-full focus:outline-none" style={{ backgroundColor: THEME.elementBg, border: `1px solid ${THEME.primary}` }} autoFocus onClick={e => { e.preventDefault(); e.stopPropagation(); }} onKeyDown={e => { if (e.key === 'Enter') handleSaveRename(e, proj.id, proj.source); if (e.key === 'Escape') handleCancelRename(e); }} /> 
                            <button onClick={(e) => handleSaveRename(e, proj.id, proj.source)} className="text-green-400 hover:text-green-300 p-1"> <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg> </button> 
                            <button onClick={(e) => handleCancelRename(e)} className="text-red-400 hover:text-red-300 p-1"> <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg> </button> 
                        </div> 
                    ) : ( 
                        <div className="truncate group-hover:text-[#F3C648] transition-colors">{proj.name}</div> 
                    )} 
                    {publishErrors.has(proj.id) && <div className="text-[9px] text-red-400 mt-0.5 truncate">{publishErrors.get(proj.id)}</div>}
                </td> 
                {isLocal ? (
                    <td className="py-1 px-2 align-middle text-right w-16" onClick={e => e.stopPropagation()}>
                        <button 
                            onClick={(e) => handlePublishProject(e, proj.id)}
                            disabled={publishingIds.has(proj.id)}
                            className="text-[10px] bg-[#2a0f14] text-[#F3C648] border border-[#4a1e26] hover:bg-[#4a1e26] hover:border-[#F3C648] px-2 py-0.5 rounded transition-all whitespace-nowrap"
                        >
                            {publishingIds.has(proj.id) ? '...' : 'Publish'}
                        </button>
                    </td>
                ) : (
                    <>
                        <td className="py-1 px-2 align-middle text-right text-[#6c757d] whitespace-nowrap">{new Date(proj.date).toLocaleDateString()}</td> 
                        <td className="py-1 px-2 align-middle w-8 text-center" onClick={(e) => e.stopPropagation()}> 
                            <button className="p-1 text-[#aab0bb] hover:text-white rounded hover:bg-[#404040]" onClick={(e) => { e.stopPropagation(); setProjectMenuOpenId(projectMenuOpenId === proj.id ? null : proj.id); }}> <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="1"></circle><circle cx="12" cy="5" r="1"></circle><circle cx="12" cy="19" r="1"></circle></svg> </button> 
                            {projectMenuOpenId === proj.id && ( <div className="absolute right-2 top-6 shadow-xl rounded z-[50] w-32 flex flex-col py-1" style={{ backgroundColor: THEME.panelBg, border: `1px solid ${THEME.border}` }}> <button className="text-left px-3 py-2 hover:bg-[#333] text-[#e6e9ef]" onClick={(e) => handleStartRename(e, proj.id, proj.name)}>Edit Name</button> <button className="text-left px-3 py-2 hover:bg-[#333] text-[#e6e9ef]" onClick={(e) => handleDownloadProject(e, proj.id, proj.name, proj.source)}>Download</button> <button className="text-left px-3 py-2 hover:bg-[#333] text-red-400 font-medium" onClick={(e) => handleRemoveProject(e, proj.id)}>Remove</button> </div> )} 
                        </td>
                    </>
                )}
            </tr> ))} </tbody> </table>
        </div>
      </div>
    );
  };

  const renderExploreHbaSidebar = () => {
    const localProjects = recentProjects.filter(p => p.source === 'local');
    const sharedProjects = recentProjects.filter(p => p.source === 'cloud');

    return (
    <>
      <div className="p-4 flex items-center justify-between" style={{ borderBottom: `1px solid ${THEME.border}` }}>
        <div className="flex items-center gap-3"> <button onClick={handleBackToLanding} className="text-sm text-[#aab0bb] hover:text-white transition-colors"> &larr; Back </button> <h1 className="text-base font-semibold text-[#F3C648]">Visualize</h1> </div>
        <SidebarCollapseButton />
      </div>
      <div className="p-4 space-y-3" style={{ backgroundColor: THEME.panelBg, borderBottom: `1px solid ${THEME.border}` }}>
        <h2 className="font-semibold">Upload Data File</h2> <p className='text-xs text-[#aab0bb]'>Select a CSV file with hard braking & acceleration events to visualize them on the map.</p> 
        <div className="flex flex-col gap-2">
            <input type="file" id="csv-upload" accept=".csv,text/csv" onChange={handleFileUpload} className="hidden" disabled={isHbaLoading} /> 
            <label htmlFor="csv-upload" className={`w-full block text-center rounded-md py-2 px-3 font-semibold transition-colors ${isHbaLoading ? 'opacity-50 cursor-not-allowed' : 'hover:brightness-110 cursor-pointer'}`} style={{ backgroundColor: THEME.primary, color: THEME.primaryText }}> {isHbaLoading ? 'Processing...' : 'Select CSV File'} </label> 
            <button onClick={handleLoadSampleData} disabled={isHbaLoading} className="w-full block text-center rounded-md py-2 px-3 font-medium text-xs hover:bg-[#404040] hover:text-white transition-colors" style={{ backgroundColor: THEME.inputBg, color: '#cccccc', border: `1px solid ${THEME.border}` }}>Load Sample Data</button>
        </div>
        {isHbaLoading && <p className="text-xs text-center text-[#aab0bb]">⏳ Loading file... Please wait.</p>} {hbaStatus && <p className={`text-xs text-center p-2 rounded-md ${hbaStatus.type === 'error' ? 'bg-red-900/50 text-red-300' : 'bg-green-900/50 text-green-300'}`}>{hbaStatus.message}</p>}
        {hbaData && ( <div className="space-y-2 pt-2"> <h2 className="font-semibold text-sm">Results</h2> {isRendering && ( <div className="w-full rounded-full h-2.5" style={{ backgroundColor: THEME.elementBg, border: `1px solid ${THEME.border}` }}> <div className="h-2.5 rounded-full" style={{ width: `${renderProgress}%`, backgroundColor: THEME.primary }}></div> </div> )} </div> )}
      </div>
      <div className="flex-grow flex flex-col min-h-0 bg-[#0c0f14] overflow-y-auto">
          {recentProjects.length === 0 && <p className="text-xs text-[#aab0bb] text-center py-4">No recent projects.</p>}
          <ProjectList projects={localProjects} title="Local Files" isLocal={true} />
          <ProjectList projects={sharedProjects} title="Shared Files" isLocal={false} />
      </div>
    </>
  );
  };

  return (
    <div className="flex flex-col h-screen font-sans text-sm text-[#e6e9ef] overflow-hidden" style={{ backgroundColor: THEME.bgDark }}>
      <style>{`.hba-arrow-icon { transition: opacity 0.2s ease; }`}</style>
      
      {/* Global Header */}
      <Header />

      <div className={`flex-1 grid transition-all duration-300 h-full min-h-0`} style={{ gridTemplateColumns: isSidebarOpen ? `${sidebarWidth}px 1fr` : '0px 1fr' }}>
          <aside className={`flex flex-col overflow-hidden relative`} style={{ backgroundColor: THEME.panelBg, borderRight: `1px solid ${THEME.border}`, width: isSidebarOpen ? sidebarWidth : 0 }}>
             <div className="flex-1 overflow-y-auto overflow-x-hidden">
                {appMode === 'landing' ? renderLandingSidebar() : appMode === 'get' ? renderGetHbaSidebar() : renderExploreHbaSidebar()}
             </div>
             {isSidebarOpen && (
                 <div 
                    className="absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-[#F3C648] transition-colors z-50"
                    onMouseDown={(e) => { e.preventDefault(); setIsSidebarResizing(true); }}
                 />
             )}
          </aside>
          
          <main className="relative bg-black w-full h-full min-w-0">
            <div id="map" ref={mapRef} className="absolute inset-0 z-0"></div>
            {!isSidebarOpen && (
                <button onClick={() => setIsSidebarOpen(true)} className="absolute top-4 left-4 z-[1000] backdrop-blur p-2 rounded hover:border-[#F3C648] text-[#e6e9ef] shadow-lg transition-colors" style={{ backgroundColor: `${THEME.panelBg}E6`, border: `1px solid ${THEME.border}` }} title="Expand Sidebar">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="13 17 18 12 13 7"></polyline><polyline points="6 17 11 12 6 7"></polyline></svg>
                </button>
            )}
            
            <div className="absolute top-4 right-4 z-[1500] flex flex-col gap-2 items-end">
                <MapControls 
                    mapTheme={mapTheme} setMapTheme={setMapTheme} showHbaVisuals={showHbaVisuals}
                    severities={hbaStats ? hbaStats.severities : []} activeSeverities={activeSeverities} colorMap={activeColorMap} onToggle={toggleSeverity} onReset={handleResetSelection} isDirty={isFilterDirty}
                    selectionTool={selectionTool} setSelectionTool={setSelectionTool} hasSelection={selectedEventIds.size > 0} onClearSelection={() => setSelectedEventIds(new Set())}
                    routeBufferFeet={routeBufferFeet} setRouteBufferFeet={setRouteBufferFeet} onApplyRouteSelection={handleApplyRouteSelection} onClearRoutePoints={handleClearRoutePoints} routePointsCount={selectionRouteStops.length} isRouteSelectionLoading={isRouteSelectionLoading}
                    activeDirections={activeDirections} onToggleDirection={toggleDirection}
                    visMode={visMode} setVisMode={setVisMode} visSettings={visSettings} setVisSettings={setVisSettings} colorRampIndex={colorRampIndex} setColorRampIndex={setColorRampIndex} isRampReversed={isRampReversed} setIsRampReversed={setIsRampReversed}
                    maxHeight={`calc(100vh - ${timelineHeight}px - 80px)`}
                    pointDisplayMode={pointDisplayMode} setPointDisplayMode={setPointDisplayMode} speedFilters={speedFilters} setSpeedFilters={setSpeedFilters}
                    activeTurningMotions={activeTurningMotions} onToggleTurningMotion={toggleTurningMotion}
                />
            </div>

            {showHbaVisuals && hbaStats && (
                <HbaBottomPanel 
                    activeTab={bottomPanelTab} setActiveTab={setBottomPanelTab} timelineData={hbaStats.chartData} speedData={speedStats} severities={hbaStats.severities} activeSeverities={activeSeverities} colorMap={activeColorMap} timelineMode={timelineMode} setTimelineMode={setTimelineMode}
                    dateRange={dateRange} onDateRangeChange={handleDateRangeChange} canUndoDateRange={dateRangeHistory.length > 0} onUndoDateRange={handleUndoDateRange} dataDateExtent={dataDateExtent} height={timelineHeight} setHeight={setTimelineHeight}
                />
            )}
          </main>
      </div>
      <Analytics />
    </div>
  );
};

export default App;
