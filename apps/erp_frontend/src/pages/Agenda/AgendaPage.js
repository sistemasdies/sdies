import { useEffect, useState, useCallback, useMemo, useRef, useLayoutEffect } from 'react';
import MainLayout from '../../components/layout/MainLayout';
import TopBar from '../../components/layout/TopBar';
import Spinner from '../../components/common/Spinner';
import EmptyState from '../../components/common/EmptyState';
import SelectorAreaTrabajo from '../../components/common/SelectorAreaTrabajo';
import SelectorCongregacion from '../../components/common/SelectorCongregacion';
import MultiSelect from '../../components/common/MultiSelect';
import { usePerm } from '../../hooks/usePerm';
import { useAuth } from '../../context/AuthContext';
import { formatDate } from '../../utils/formato';
import {
  getEventosRango, createEvento, updateEvento, patchEvento, deleteEvento, moverEvento,
  getTiposEvento, duplicarEvento, recolorearEventos, bloquearMasivoEventos,
} from '../../api/agenda';
import { getAreasTrabajo } from '../../api/areasTrabajo';
import { getCongregaciones } from '../../api/congregaciones';
import { COLORES, COLOR_DEFECTO } from '../../utils/colores';
import toast from 'react-hot-toast';

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
const addYears = (d, n) => new Date(d.getFullYear() + n, d.getMonth(), 1);
const inicioSemana = (d) => addDays(d, -((d.getDay() + 6) % 7)); // lunes
const fmtHora = (h) => (h || '').slice(0, 5);
const mismoDia = (a, b) => a.getFullYear() === b.getFullYear()
  && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

function celdasMes(anio, mes) {
  const primero = new Date(anio, mes, 1);
  const ultimo = new Date(anio, mes + 1, 0);
  const inicio = inicioSemana(primero);
  const fin = addDays(ultimo, 6 - ((ultimo.getDay() + 6) % 7));
  const celdas = [];
  let d = inicio;
  while (d <= fin) { celdas.push(d); d = addDays(d, 1); }
  return celdas;
}

// Cuadrícula fija de 6 semanas (42 días) para que el modal de duplicar
// mantenga siempre el mismo tamaño independientemente del mes.
function celdasMesFijo(anio, mes) {
  const inicio = inicioSemana(new Date(anio, mes, 1));
  return Array.from({ length: 42 }, (_, i) => addDays(inicio, i));
}

function rangoVista(vista, fecha) {
  const y = fecha.getFullYear();
  const m = fecha.getMonth();
  if (vista === 'anio') return { desde: iso(new Date(y, 0, 1)), hasta: iso(new Date(y, 11, 31)) };
  if (vista === 'mes') return { desde: iso(new Date(y, m, 1)), hasta: iso(new Date(y, m + 1, 0)) };
  if (vista === 'semana') {
    const s = inicioSemana(fecha);
    return { desde: iso(s), hasta: iso(addDays(s, 6)) };
  }
  return { desde: iso(fecha), hasta: iso(fecha) };
}

const FORM_VACIO = {
  fecha: '', hora: '09:00', tipo_evento: '', area: '', congregacion: '',
  descripcion: '', comentarios: '', color: COLOR_DEFECTO,
  SwBloqueado: false,
  repetir: false,
  recurrencia: REC_VACIO(),
};

function REC_VACIO() {
  return {
    tipo: 'semanal', intervalo: 1, dias_semana: [], dia_mes: 15,
    ordinales: [], dia_semana: 0, cada_n: 1, cada_unidad: 'dias',
    fin_tipo: 'ocurrencias', n: 12, hasta: '',
  };
}

const DIAS_SEMANA = [
  { v: 0, l: 'Lun' }, { v: 1, l: 'Mar' }, { v: 2, l: 'Mié' },
  { v: 3, l: 'Jue' }, { v: 4, l: 'Vie' }, { v: 5, l: 'Sáb' }, { v: 6, l: 'Dom' },
];
const ORDINALES = [
  { v: 1, l: '1º' }, { v: 2, l: '2º' }, { v: 3, l: '3º' },
  { v: 4, l: '4º' }, { v: 5, l: '5º' }, { v: 'ultimo', l: 'Último' },
];

const hoyISO = () => iso(new Date());

// Tamaño mínimo seguro del marco de los 12 meses según columnas, texto y eventos.
const minimoAnio = (columnas, mostrarTexto, fontSize, maxLineas) => {
  const filas = Math.ceil(12 / columnas);
  const altoDia = mostrarTexto ? 18 + maxLineas * Math.ceil(fontSize * 1.2) : 20;
  const altoMes = 46 + 6 * altoDia + 8;   // cabecera + semana + hasta 6 filas de días
  const anchoMes = 190;
  return {
    w: columnas * anchoMes + (columnas - 1) * 10 + 16,
    h: filas * altoMes + (filas - 1) * 10 + 16,
  };
};

export default function AgendaPage() {
  const { canEnter, canAdd, canEdit, canDel } = usePerm(window.location.pathname);
  const { hasModulePermission, user } = useAuth();
  const canMover = hasModulePermission('agenda', 'cambiar_fecha');
  // On/Off del bloqueo: permiso de edición de agenda o rol Administrador.
  const puedeBloquear = canEdit || !!user?.puede_asumir_roles;

  const [vista, setVista] = useState('mes');        // anio | mes | semana | dia
  const [modo, setModo] = useState('calendario');    // calendario | listado
  const [fecha, setFecha] = useState(() => new Date());
  const [eventos, setEventos] = useState([]);
  const [tipos, setTipos] = useState([]);
  const [areas, setAreas] = useState([]);
  const [congregaciones, setCongregaciones] = useState([]);
  const [filtroTipo, setFiltroTipo] = useState([]);
  const [filtroArea, setFiltroArea] = useState([]);
  const [filtroCong, setFiltroCong] = useState([]);
  const [filtroDescripcion, setFiltroDescripcion] = useState('');
  const [descripcionDebounced, setDescripcionDebounced] = useState('');
  const [modoColor, setModoColor] = useState(() =>
    (['tipo', 'congregacion', 'descripcion'].includes(localStorage.getItem('agenda_pintar_por'))
      ? localStorage.getItem('agenda_pintar_por') : 'tipo'));
  const [loading, setLoading] = useState(true);
  // Viñetas de tipos: ocultas por defecto; recuerda la última elección.
  const [verVinietas, setVerVinietas] = useState(
    () => localStorage.getItem('agenda_ver_vinietas') === '1');
  const cambiarVerVinietas = (valor) => {
    setVerVinietas(valor);
    localStorage.setItem('agenda_ver_vinietas', valor ? '1' : '0');
  };

  const [modal, setModal] = useState(false);
  const [form, setForm] = useState(FORM_VACIO);
  const [editando, setEditando] = useState(null);
  const [saving, setSaving] = useState(false);
  const [selectorArea, setSelectorArea] = useState(false);
  const [selectorCong, setSelectorCong] = useState(false);
  const [arrastrando, setArrastrando] = useState(null);
  const [arrastreTactil, setArrastreTactil] = useState(null);
  const gestoArrastre = useRef(null);
  const suprimirClick = useRef(false);
  const [dup, setDup] = useState({ open: false, evento: null, mes: new Date(), sel: [] });
  const [colorPintar, setColorPintar] = useState('');
  const [modoEdicion, setModoEdicion] = useState(false);
  const [repintar, setRepintar] = useState({ open: false, color: '', total: null, cargando: false, aplicando: false });
  const [bloqMasivo, setBloqMasivo] = useState({ open: false, total: null, cargando: false, aplicando: false });

  // Vista Año: meses por fila (1 a 4, botón "dado") y tamaño del marco de los 12 meses
  const [mesesPorFila, setMesesPorFila] = useState(() => {
    const v = parseInt(localStorage.getItem('agenda_meses_por_fila'), 10);
    return [1, 2, 3, 4].includes(v) ? v : 4;
  });
  const [tamanoAnio, setTamanoAnio] = useState(() => {
    try {
      const raw = localStorage.getItem('agenda_anio_frame_size');
      if (raw) {
        const o = JSON.parse(raw);
        if (o && o.w > 0 && o.h > 0) return { w: o.w, h: o.h };
      }
    } catch (_) { /* ignora preferencia corrupta */ }
    return null;
  });
  useEffect(() => {
    localStorage.setItem('agenda_meses_por_fila', String(mesesPorFila));
  }, [mesesPorFila]);
  useEffect(() => {
    if (tamanoAnio) localStorage.setItem('agenda_anio_frame_size', JSON.stringify(tamanoAnio));
    else localStorage.removeItem('agenda_anio_frame_size');
  }, [tamanoAnio]);

  // Vista Año: mostrar textos de eventos (en vez de puntos) y tamaño de fuente
  const [anioMostrarTexto, setAnioMostrarTexto] = useState(
    () => localStorage.getItem('agenda_anio_mostrar_texto') === '1');
  const [anioTamanoTexto, setAnioTamanoTexto] = useState(() => {
    const v = parseInt(localStorage.getItem('agenda_anio_tamano_texto'), 10);
    return Number.isFinite(v) ? Math.min(16, Math.max(6, v)) : 9;
  });
  useEffect(() => {
    localStorage.setItem('agenda_anio_mostrar_texto', anioMostrarTexto ? '1' : '0');
  }, [anioMostrarTexto]);
  useEffect(() => {
    localStorage.setItem('agenda_anio_tamano_texto', String(anioTamanoTexto));
  }, [anioTamanoTexto]);

  // Al cambiar columnas, mostrar/ocultar textos o el tamaño de fuente, se
  // recalcula el marco (vuelve a auto) para que ningún mes quede deforme.
  const configAnioInicial = useRef(true);
  useEffect(() => {
    if (configAnioInicial.current) { configAnioInicial.current = false; return; }
    setTamanoAnio(null);
  }, [mesesPorFila, anioMostrarTexto, anioTamanoTexto]);

  // Tooltip de eventos del día (hover en desktop, presión larga en tablet)
  const [tipDia, setTipDia] = useState(null);
  const tipHoverTimer = useRef(null);
  const tipTouchRef = useRef(null);
  useEffect(() => () => clearTimeout(tipHoverTimer.current), []);
  useEffect(() => { setTipDia(null); }, [vista, modo, fecha]);
  useEffect(() => {
    if (!tipDia?.tactil) return;
    const cerrar = () => setTipDia(null);
    document.addEventListener('pointerdown', cerrar);
    return () => document.removeEventListener('pointerdown', cerrar);
  }, [tipDia?.tactil]);

  // Catálogos
  useEffect(() => {
    getTiposEvento({ page_size: 1000 })
      .then(r => setTipos(r.data.results || r.data || []))
      .catch(() => {});
    getAreasTrabajo({ page_size: 10000 })
      .then(r => setAreas(r.data.results || r.data || []))
      .catch(() => {});
    getCongregaciones({ page_size: 10000 })
      .then(r => setCongregaciones(r.data.results || r.data || []))
      .catch(() => {});
  }, []);

  const cargarEventos = useCallback(() => {
    const { desde, hasta } = rangoVista(vista, fecha);
    const params = { desde, hasta };
    if (filtroTipo.length) params.tipo_evento = filtroTipo.join(',');
    if (filtroArea.length) params.area = filtroArea.join(',');
    if (filtroCong.length) params.congregacion = filtroCong.join(',');
    if (descripcionDebounced) params.descripcion = descripcionDebounced;
    setLoading(true);
    getEventosRango(params)
      .then(r => setEventos(r.data || []))
      .catch(() => toast.error('No se pudieron cargar los eventos'))
      .finally(() => setLoading(false));
  }, [vista, fecha, filtroTipo, filtroArea, filtroCong, descripcionDebounced]);

  useEffect(() => { cargarEventos(); }, [cargarEventos]);

  useEffect(() => {
    if (modo !== 'listado' || !canEdit) setModoEdicion(false);
  }, [modo, canEdit]);

  const guardarEdicion = async (id, cambios) => {
    const payload = { ...cambios };
    if (payload.hora?.length === 5) payload.hora = `${payload.hora}:00`;
    if (typeof payload.descripcion === 'string') payload.descripcion = payload.descripcion.trim();
    const r = await patchEvento(id, payload);
    setEventos(prev => prev.map(ev => ev.id === id ? r.data : ev));
    return r.data;
  };

  // Debounce del filtro por descripción (evita una consulta por tecla).
  useEffect(() => {
    const t = setTimeout(() => setDescripcionDebounced(filtroDescripcion), 300);
    return () => clearTimeout(t);
  }, [filtroDescripcion]);

  // Persiste la elección de "Pintar por" entre sesiones.
  useEffect(() => {
    localStorage.setItem('agenda_pintar_por', modoColor);
  }, [modoColor]);

  const porDia = useMemo(() => {
    const m = {};
    eventos.forEach(ev => { (m[ev.fecha] = m[ev.fecha] || []).push(ev); });
    Object.values(m).forEach(a => a.sort((x, y) => (x.hora || '').localeCompare(y.hora || '')));
    return m;
  }, [eventos]);

  const minAnio = useMemo(() => {
    const maxLineas = Math.max(0, ...Object.values(porDia).map(
      arr => Math.min(3, arr.length) + (arr.length > 3 ? 1 : 0)));
    return minimoAnio(mesesPorFila, anioMostrarTexto, anioTamanoTexto, maxLineas);
  }, [porDia, mesesPorFila, anioMostrarTexto, anioTamanoTexto]);

  // ── Navegación ──────────────────────────────────────────────────────────
  const anterior = () => {
    if (vista === 'anio') setFecha(addYears(fecha, -1));
    else if (vista === 'mes') setFecha(addMonths(fecha, -1));
    else if (vista === 'semana') setFecha(addDays(fecha, -7));
    else setFecha(addDays(fecha, -1));
  };
  const siguiente = () => {
    if (vista === 'anio') setFecha(addYears(fecha, 1));
    else if (vista === 'mes') setFecha(addMonths(fecha, 1));
    else if (vista === 'semana') setFecha(addDays(fecha, 7));
    else setFecha(addDays(fecha, 1));
  };
  const irHoy = () => setFecha(new Date());
  const cambiarVista = (v) => { setVista(v); };

  const titulo = () => {
    const y = fecha.getFullYear();
    const m = fecha.getMonth();
    if (vista === 'anio') return `Año ${y}`;
    if (vista === 'mes') return `${MESES[m]} ${y}`;
    if (vista === 'semana') {
      const s = inicioSemana(fecha);
      return `${MESES_CORTOS[s.getMonth()]} ${s.getDate()} — ${MESES_CORTOS[addDays(s, 6).getMonth()]} ${addDays(s, 6).getDate()} ${addDays(s, 6).getFullYear()}`;
    }
    return formatDate(iso(fecha));
  };

  // ── Formulario ──────────────────────────────────────────────────────────
  const abrirNuevo = (fechaInicial) => {
    setEditando(null);
    setForm({ ...FORM_VACIO, fecha: fechaInicial || hoyISO() });
    setModal(true);
  };
  const abrirEditar = (ev) => {
    setEditando(ev);
    setForm({
      fecha: ev.fecha || '',
      hora: fmtHora(ev.hora) || '09:00',
      tipo_evento: ev.tipo_evento || '',
      area: ev.area || '',
      congregacion: ev.congregacion || '',
      descripcion: ev.descripcion || '',
      comentarios: ev.comentarios || '',
      color: ev.color || COLOR_DEFECTO,
      SwBloqueado: !!ev.SwBloqueado,
      repetir: false,
      recurrencia: REC_VACIO(),
    });
    setModal(true);
  };

  const toggleBloqueo = async (ev) => {
    try {
      const r = await patchEvento(ev.id, { SwBloqueado: !ev.SwBloqueado });
      setEventos(prev => prev.map(x => x.id === ev.id ? r.data : x));
      toast.success(r.data?.SwBloqueado ? 'Evento bloqueado' : 'Evento desbloqueado');
    } catch (err) {
      toast.error(err.response?.data?.detail || 'No se pudo cambiar el bloqueo');
    }
  };

  const guardar = async (e) => {
    e.preventDefault();
    if (!form.fecha || !form.hora || !form.tipo_evento || !form.area
      || !form.congregacion || !form.descripcion.trim()) {
      toast.error('Complete fecha, hora, tipo, área, congregación y descripción.');
      return;
    }
    // Un evento bloqueado solo admite cambiar el estado de bloqueo (On/Off).
    const payload = editando?.SwBloqueado
      ? { SwBloqueado: !!form.SwBloqueado }
      : {
          fecha: form.fecha,
          hora: form.hora.length === 5 ? `${form.hora}:00` : form.hora,
          tipo_evento: form.tipo_evento,
          area: form.area,
          congregacion: form.congregacion,
          descripcion: form.descripcion.trim(),
          comentarios: form.comentarios,
          color: form.color || COLOR_DEFECTO,
          SwBloqueado: !!form.SwBloqueado,
        };

    // Recurrencia
    if (form.repetir && !editando?.SwBloqueado) {
      const rec = form.recurrencia;
      if (rec.tipo === 'semanal' && !rec.dias_semana.length) {
        toast.error('Seleccione al menos un día de la semana.'); return;
      }
      if (rec.tipo === 'nsemana' && !rec.ordinales.length) {
        toast.error('Seleccione al menos un ordinal (1º, 2º…).'); return;
      }
      if (rec.tipo === 'cada' && !(rec.cada_n > 0)) {
        toast.error('Indique un intervalo mayor que cero.'); return;
      }
      if (rec.fin_tipo === 'ocurrencias' && !(rec.n > 0)) {
        toast.error('Indique cuántas ocurrencias generar.'); return;
      }
      if (rec.fin_tipo === 'fecha' && !rec.hasta) {
        toast.error('Indique la fecha fin de la recurrencia.'); return;
      }
      const r = { tipo: rec.tipo };
      if (rec.tipo === 'diaria') r.intervalo = rec.intervalo || 1;
      if (rec.tipo === 'semanal') r.dias_semana = rec.dias_semana;
      if (rec.tipo === 'mensual') r.dia_mes = rec.dia_mes;
      if (rec.tipo === 'nsemana') { r.ordinales = rec.ordinales; r.dia_semana = rec.dia_semana; }
      if (rec.tipo === 'cada') { r.cada_n = rec.cada_n; r.cada_unidad = rec.cada_unidad; }
      r.fin = { tipo: rec.fin_tipo };
      if (rec.fin_tipo === 'ocurrencias') r.fin.n = rec.n;
      else r.fin.hasta = rec.hasta;
      payload.recurrencia = r;
    }

    setSaving(true);
    try {
      let r;
      if (editando) {
        r = await updateEvento(editando.id, payload);
      } else {
        r = await createEvento(payload);
      }
      const n = r.data?.recurrencia_creadas;
      const desbloqueado = editando?.SwBloqueado && !form.SwBloqueado;
      toast.success(desbloqueado ? 'Evento desbloqueado'
        : n ? `Evento ${editando ? 'actualizado' : 'creado'} · ${n} repetición(es) generada(s)`
        : `Evento ${editando ? 'actualizado' : 'creado'}`);
      setModal(false);
      cargarEventos();
    } catch (err) {
      const d = err.response?.data;
      const msg = d?.detail || d?.congregacion?.[0] || d?.descripcion?.[0] || 'Error al guardar';
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const eliminar = async (ev) => {
    if (!window.confirm(`¿Eliminar el evento "${ev.descripcion}"?`)) return;
    try {
      await deleteEvento(ev.id);
      toast.success('Evento eliminado');
      setModal(false);
      cargarEventos();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'No se pudo eliminar el evento');
    }
  };

  // ── Duplicar (copias independientes en fechas elegidas) ─────────────────
  const abrirDuplicar = (ev) => {
    setDup({ open: true, evento: ev, mes: parse(ev.fecha), sel: [] });
  };
  const toggleDupDia = (d) => {
    const key = iso(d);
    setDup(p => ({
      ...p,
      sel: p.sel.includes(key) ? p.sel.filter(x => x !== key) : [...p.sel, key],
    }));
  };
  const confirmarDuplicar = async () => {
    if (!dup.evento || !dup.sel.length) return;
    try {
      const r = await duplicarEvento(dup.evento.id, { fechas: dup.sel });
      toast.success(`${r.data.creados || dup.sel.length} copia(s) creada(s)`);
      setDup({ open: false, evento: null, mes: new Date(), sel: [] });
      cargarEventos();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'No se pudo duplicar el evento');
    }
  };

  // ── Drag & drop (mover fecha): HTML5 en mouse y Pointer Events en touch ──
  const moverEventoAFecha = async (id, fechaISO) => {
    try {
      await moverEvento(id, { fecha: fechaISO });
      toast.success('Evento movido');
      cargarEventos();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'No se pudo mover el evento');
    }
  };

  const onDrop = async (e, fechaISO) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain') || arrastrando;
    setArrastrando(null);
    if (!id) return;
    if (eventos.find(ev => String(ev.id) === String(id))?.SwBloqueado) {
      toast.error('El evento está bloqueado; no se puede mover.');
      return;
    }
    await moverEventoAFecha(id, fechaISO);
  };
  const onDragStart = (e, ev) => {
    if (ev.SwBloqueado) { e.preventDefault(); return; }
    e.dataTransfer.setData('text/plain', ev.id);
    e.dataTransfer.effectAllowed = 'move';
    setArrastrando(ev.id);
  };

  const onPointerDown = (e, ev) => {
    if (!canMover || ev.SwBloqueado || e.pointerType === 'mouse' || e.button !== 0) return;
    gestoArrastre.current = {
      evento: ev, pointerId: e.pointerId,
      inicioX: e.clientX, inicioY: e.clientY, activo: false, destino: null,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e) => {
    const gesto = gestoArrastre.current;
    if (!gesto || gesto.pointerId !== e.pointerId) return;
    const distancia = Math.hypot(e.clientX - gesto.inicioX, e.clientY - gesto.inicioY);
    if (!gesto.activo && distancia < 10) return;
    e.preventDefault();
    const celda = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-fecha]');
    const destino = celda?.dataset.fecha || null;
    gestoArrastre.current = { ...gesto, activo: true, destino };
    setArrastreTactil({
      evento: gesto.evento, x: e.clientX, y: e.clientY, destino,
    });
  };

  const limpiarArrastreTactil = (e) => {
    if (e?.currentTarget.hasPointerCapture?.(gestoArrastre.current?.pointerId)) {
      e.currentTarget.releasePointerCapture(gestoArrastre.current.pointerId);
    }
    gestoArrastre.current = null;
    setArrastreTactil(null);
  };

  const onPointerUp = async (e) => {
    const gesto = gestoArrastre.current;
    if (!gesto || gesto.pointerId !== e.pointerId) return;
    if (gesto.activo) {
      e.preventDefault();
      suprimirClick.current = true;
      setTimeout(() => { suprimirClick.current = false; }, 500);
      const destino = gesto.destino;
      const evento = gesto.evento;
      limpiarArrastreTactil(e);
      if (destino && destino !== evento.fecha) {
        await moverEventoAFecha(evento.id, destino);
      }
      return;
    }
    limpiarArrastreTactil(e);
  };

  const onPointerCancel = (e) => {
    if (gestoArrastre.current?.activo) {
      suprimirClick.current = true;
      setTimeout(() => { suprimirClick.current = false; }, 500);
    }
    limpiarArrastreTactil(e);
  };

  const bloqueado = !!editando?.SwBloqueado;
  const deshabilitarCampos = !!editando && (bloqueado || !canEdit);

  const limpiarFiltros = () => {
    setFiltroTipo([]); setFiltroArea([]); setFiltroCong([]); setFiltroDescripcion('');
  };

  const hayFiltros = filtroTipo.length > 0 || filtroArea.length > 0
    || filtroCong.length > 0 || filtroDescripcion.trim() !== '';

  // ── Repintado en grupo ("Pintar Con:") ───────────────────────────────────
  const filtrosRepintar = () => ({
    tipo_evento: filtroTipo,
    area: filtroArea,
    congregacion: filtroCong,
    descripcion: filtroDescripcion,
  });

  const abrirRepintar = (color) => {
    setColorPintar(color);
    setRepintar({ open: true, color, total: null, cargando: true, aplicando: false });
    recolorearEventos({ ...filtrosRepintar(), color, solo_contar: true })
      .then(r => setRepintar(m => ({ ...m, total: r.data?.total ?? 0, cargando: false })))
      .catch(() => {
        setColorPintar('');
        setRepintar({ open: false, color: '', total: null, cargando: false, aplicando: false });
        toast.error('No se pudo calcular el total de eventos');
      });
  };

  const confirmarRepintar = () => {
    setRepintar(m => ({ ...m, aplicando: true }));
    recolorearEventos({ ...filtrosRepintar(), color: repintar.color })
      .then(r => {
        toast.success(`${r.data?.actualizados ?? 0} evento(s) repintado(s)`);
        setColorPintar('');
        setRepintar({ open: false, color: '', total: null, cargando: false, aplicando: false });
        cargarEventos();
      })
      .catch(err => {
        setRepintar(m => ({ ...m, aplicando: false }));
        toast.error(err.response?.data?.detail || 'No se pudieron repintar los eventos');
      });
  };

  const cancelarRepintar = () => {
    setColorPintar('');
    setRepintar({ open: false, color: '', total: null, cargando: false, aplicando: false });
  };

  // ── Bloqueo / desbloqueo masivo según filtros ─────────────────────────────
  const abrirBloqueoMasivo = () => {
    if (!hayFiltros) {
      toast.error('Seleccione al menos un filtro (tipo, área, congregación o descripción).');
      return;
    }
    setBloqMasivo({ open: true, total: null, cargando: true, aplicando: false });
    bloquearMasivoEventos({ ...filtrosRepintar(), solo_contar: true })
      .then(r => setBloqMasivo(m => ({ ...m, total: r.data?.total ?? 0, cargando: false })))
      .catch(err => {
        setBloqMasivo({ open: false, total: null, cargando: false, aplicando: false });
        toast.error(err.response?.data?.detail || 'No se pudo calcular el total de eventos');
      });
  };

  const aplicarBloqueoMasivo = (valor) => {
    setBloqMasivo(m => ({ ...m, aplicando: true }));
    bloquearMasivoEventos({ ...filtrosRepintar(), SwBloqueado: valor })
      .then(r => {
        toast.success(`${r.data?.actualizados ?? 0} evento(s) ${valor ? 'bloqueado(s)' : 'desbloqueado(s)'}`);
        setBloqMasivo({ open: false, total: null, cargando: false, aplicando: false });
        cargarEventos();
      })
      .catch(err => {
        setBloqMasivo(m => ({ ...m, aplicando: false }));
        toast.error(err.response?.data?.detail || 'No se pudo aplicar el bloqueo masivo');
      });
  };

  const recargarTipos = () => {
    getTiposEvento({ page_size: 1000 })
      .then(r => { setTipos(r.data.results || r.data || []); toast.success('Tipos actualizados'); })
      .catch(() => toast.error('No se pudieron actualizar los tipos'));
  };

  // ── Helpers de render ───────────────────────────────────────────────────
  const colorTipo = (id) => tipos.find(t => t.id === id)?.color || '#0d6efd';
  const iconoTipo = (id) => tipos.find(t => t.id === id)?.icono || 'bi-dot';
  const nombreArea = (cod) => areas.find(a => a.codigo_area === cod)?.nombre_area || cod;
  const nombreCong = (cod) => congregaciones.find(c => c.codigo === cod)?.nombre || cod;

  // Color del evento según el modo "Pintar por" (Tipo / Congregación / Descripción).
  const colorDe = (ev) => {
    if (modoColor === 'congregacion') return ev.congregacion_color || '#6c757d';
    if (modoColor === 'descripcion') return ev.color || '#6c757d';
    return ev.tipo_evento_color || colorTipo(ev.tipo_evento);
  };

  // Handlers compartidos por las celdas de día (VistaAnio y VistaMes).
  const cerrarTooltip = () => {
    clearTimeout(tipHoverTimer.current);
    setTipDia(null);
  };
  const eventosDiaTooltip = (key) => ({
    onPointerEnter: (e) => {
      if (e.pointerType === 'touch') return;
      clearTimeout(tipHoverTimer.current);
      tipHoverTimer.current = setTimeout(() => {
        setTipDia({ fecha: key, x: e.clientX, y: e.clientY, tactil: false });
      }, 180);
    },
    onPointerMove: (e) => {
      if (e.pointerType === 'touch') {
        const t = tipTouchRef.current;
        if (!t || e.pointerId !== t.id) return;
        if (Math.hypot(e.clientX - t.x, e.clientY - t.y) > 10) {
          clearTimeout(t.timer);
          tipTouchRef.current = null;
        }
        return;
      }
      setTipDia(prev => prev && prev.fecha === key && !prev.tactil
        ? { ...prev, x: e.clientX, y: e.clientY } : prev);
    },
    onPointerLeave: (e) => {
      if (e.pointerType === 'touch') {
        const t = tipTouchRef.current;
        if (t && e.pointerId === t.id) { clearTimeout(t.timer); tipTouchRef.current = null; }
        return;
      }
      clearTimeout(tipHoverTimer.current);
      setTipDia(prev => prev && !prev.tactil ? null : prev);
    },
    onPointerDown: (e) => {
      if (e.pointerType !== 'touch') return;
      if (e.target.closest('[data-evento-chip], button')) return;
      if (tipTouchRef.current) clearTimeout(tipTouchRef.current.timer);
      const x = e.clientX, y = e.clientY;
      const timer = setTimeout(() => {
        tipTouchRef.current = null;
        suprimirClick.current = true;
        setTimeout(() => { suprimirClick.current = false; }, 1500);
        if (navigator.vibrate) navigator.vibrate(15);
        setTipDia({ fecha: key, x, y, tactil: true });
      }, 700);
      tipTouchRef.current = { id: e.pointerId, x, y, timer };
    },
    onPointerUp: (e) => {
      const t = tipTouchRef.current;
      if (t && e.pointerId === t.id) { clearTimeout(t.timer); tipTouchRef.current = null; }
    },
    onPointerCancel: (e) => {
      const t = tipTouchRef.current;
      if (t && e.pointerId === t.id) { clearTimeout(t.timer); tipTouchRef.current = null; }
    },
  });
  const clickDia = (d, evUnico = null) => {
    if (suprimirClick.current) { suprimirClick.current = false; return; }
    if (evUnico) { abrirEditar(evUnico); return; }
    setFecha(d);
    setVista('dia');
  };

  const chip = (ev, extraCls = '', wrap = false) => {
    const bloqueado = !!ev.SwBloqueado;
    const movible = canMover && !bloqueado;
    return (
      <div key={ev.id}
        data-evento-chip="1"
        draggable={movible}
        onDragStart={(e) => onDragStart(e, ev)}
        onPointerDown={(e) => onPointerDown(e, ev)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onClick={(e) => {
          e.stopPropagation();
          if (suprimirClick.current) {
            suprimirClick.current = false;
            return;
          }
          abrirEditar(ev);
        }}
        title={`${fmtHora(ev.hora)} · ${ev.descripcion} · ${ev.area_nombre || nombreArea(ev.area)} · ${ev.congregacion_nombre || nombreCong(ev.congregacion)}${bloqueado ? ' · BLOQUEADO' : ''}`}
        className={`text-white small rounded px-1 mb-1 ${wrap ? '' : 'text-truncate'} ${extraCls}`}
        style={{ background: colorDe(ev), cursor: bloqueado ? 'not-allowed' : (movible ? 'grab' : 'pointer'),
                 maxWidth: '100%', lineHeight: 1.3,
                 touchAction: movible ? 'none' : 'auto',
                 opacity: arrastreTactil?.evento.id === ev.id ? 0.45 : 1,
                 ...(wrap ? { whiteSpace: 'normal', overflowWrap: 'anywhere', wordBreak: 'break-word' } : {}) }}>
        {bloqueado && <i className="bi bi-lock-fill me-1" title="Evento bloqueado"></i>}
        <i className={`bi ${ev.tipo_evento_icono || iconoTipo(ev.tipo_evento)} me-1`}></i>
        <span className="fw-semibold">{fmtHora(ev.hora)}</span> {ev.descripcion}
      </div>
    );
  };

  const celdaDia = (d, eventosDia) => {
    const key = iso(d);
    const lista = eventosDia || [];
    const esHoy = mismoDia(d, new Date());
    const fuera = d.getMonth() !== fecha.getMonth();
    return (
      <div
        key={key}
        data-fecha={key}
        {...eventosDiaTooltip(key)}
        onDragOver={(e) => canMover && e.preventDefault()}
        onDrop={(e) => canMover && onDrop(e, key)}
        onClick={() => clickDia(d)}
        className={`border p-1 position-relative ${fuera ? 'bg-light text-muted' : ''}
          ${arrastreTactil?.destino === key ? 'border-success border-3' : ''}`}
        style={{ minHeight: 92, minWidth: 0, cursor: 'pointer', flex: '1 0 14.28%' }}>
        <div className="d-flex justify-content-between align-items-center">
          <span className={`fw-semibold small rounded-circle text-center ${esHoy ? 'bg-success text-white' : ''}`}
            style={{ width: 22, height: 22, lineHeight: '22px' }}>{d.getDate()}</span>
          {canAdd && (
            <button type="button" className="btn btn-sm p-0 text-muted"
              style={{ width: 18, height: 18, lineHeight: '16px', fontSize: 14, opacity: 0.45 }}
              title="Agregar evento"
              onClick={(e) => { e.stopPropagation(); abrirNuevo(key); }}>
              <i className="bi bi-plus-lg"></i>
            </button>
          )}
        </div>
        {lista.slice(0, 3).map(ev => chip(ev, '', true))}
        {lista.length > 3 && <div className="small text-muted">+{lista.length - 3} más</div>}
      </div>
    );
  };

  if (!canEnter) {
    return (
      <MainLayout>
        <TopBar title="Agenda" />
        <div className="p-4">
          <EmptyState icon="bi-shield-lock" title="Sin acceso"
            subtitle="No tiene permiso para acceder a la agenda." />
        </div>
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      {/* Barra superior fija: no se mueve con el scroll */}
      <TopBar title="Agenda" sticky>
        <span className="text-muted">· {titulo()}</span>
        <span className="badge text-bg-light">{eventos.length} evento(s)</span>
      </TopBar>
      <div className="p-4">
        {/* Barra de controles */}
        <div className="card border-0 shadow-sm mb-3">
          <div className="card-body py-2">
            <div className="row g-2 align-items-center">
              <div className="col-auto">
                <div className="btn-group btn-group-sm">
                  <button className={`btn ${modo === 'calendario' ? 'btn-success' : 'btn-outline-success'}`}
                    onClick={() => setModo('calendario')}>
                    <i className="bi bi-calendar3 me-1"></i>Calendario
                  </button>
                  <button className={`btn ${modo === 'listado' ? 'btn-success' : 'btn-outline-success'}`}
                    onClick={() => setModo('listado')}>
                    <i className="bi bi-list-ul me-1"></i>Listado
                  </button>
                </div>
              </div>
              <div className="col-auto">
                <div className="btn-group btn-group-sm">
                  {[['anio', 'Año'], ['mes', 'Mes'], ['semana', 'Semana'], ['dia', 'Día']].map(([v, l]) => (
                    <button key={v}
                      className={`btn ${vista === v ? 'btn-dark' : 'btn-outline-secondary'}`}
                      onClick={() => cambiarVista(v)}>{l}</button>
                  ))}
                </div>
              </div>
              <div className="col-auto">
                <div className="btn-group btn-group-sm">
                  <button className="btn btn-outline-secondary" onClick={anterior}><i className="bi bi-chevron-left"></i></button>
                  <button className="btn btn-outline-secondary" onClick={irHoy}>Hoy</button>
                  <button className="btn btn-outline-secondary" onClick={siguiente}><i className="bi bi-chevron-right"></i></button>
                </div>
              </div>
              <div className="col-auto d-flex align-items-center gap-1">
                <select className="form-select form-select-sm" style={{ width: 'auto' }} title="Escoger año"
                  value={fecha.getFullYear()}
                  onChange={e => setFecha(new Date(Number(e.target.value), fecha.getMonth(), 1))}>
                  {Array.from({ length: 21 }, (_, i) => new Date().getFullYear() - 10 + i).map(a => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
                {modo === 'calendario' && (
                  <button type="button" className="btn btn-sm btn-outline-secondary"
                    style={{ minWidth: 34, height: 31 }}
                    title={`Meses por fila en el año: ${mesesPorFila} (clic para cambiar entre 1 y 4)`}
                    onClick={() => {
                      setMesesPorFila(n => (n % 4) + 1);
                      if (vista !== 'anio') setVista('anio');
                    }}>
                    <i className={`bi bi-dice-${mesesPorFila}`}></i>
                  </button>
                )}
              </div>
              <div className="col"></div>
              <div className="col-auto d-flex gap-2 align-items-center flex-wrap">
                <input type="search" className="form-control form-control-sm" style={{ width: 160 }}
                  placeholder="Descripción..."
                  title="Buscar eventos por descripción"
                  value={filtroDescripcion}
                  onChange={e => setFiltroDescripcion(e.target.value)} />
                <div style={{ width: 170 }}>
                  <MultiSelect options={tipos} value={filtroTipo} onChange={setFiltroTipo}
                    getKey={t => t.id} getLabel={t => t.nombre} getChipLabel={t => t.nombre}
                    getColor={t => t.color} placeholder="Tipo: todos" />
                </div>
                <div style={{ width: 170 }}>
                  <MultiSelect options={areas} value={filtroArea} onChange={setFiltroArea}
                    getKey={a => a.codigo_area} getLabel={a => a.nombre_area}
                    getChipLabel={a => a.nombre_area} placeholder="Área: todas" />
                </div>
                <div style={{ width: 190 }}>
                  <MultiSelect options={congregaciones} value={filtroCong} onChange={setFiltroCong}
                    getKey={c => c.codigo} getLabel={c => c.nombre} getChipLabel={c => c.nombre}
                    getColor={c => c.color} placeholder="Congregación: todas" />
                </div>
                <div className="form-check mb-0 ms-1">
                  <input className="form-check-input" type="checkbox" id="verVinietas"
                    checked={verVinietas} onChange={e => cambiarVerVinietas(e.target.checked)} />
                  <label className="form-check-label small" htmlFor="verVinietas">Ver viñetas</label>
                </div>
                {(filtroTipo.length || filtroArea.length || filtroCong.length || filtroDescripcion) && (
                  <button className="btn btn-sm btn-outline-danger" onClick={limpiarFiltros}>
                    <i className="bi bi-x-lg me-1"></i>Todos
                  </button>
                )}
              </div>
              <div className="col-auto">
                <button className="btn btn-sm btn-success" onClick={() => abrirNuevo()} disabled={!canAdd}>
                  <i className="bi bi-plus-lg me-1"></i>Nuevo evento
                </button>
              </div>
            </div>

            {/* Leyenda de tipos: solo si se marca "Ver viñetas" */}
            {verVinietas && tipos.length > 0 && (
              <div className="d-flex flex-wrap gap-2 mt-2 pt-2 border-top">
                {tipos.map(t => (
                  <span key={t.id} className="badge" style={{ background: t.color, color: '#fff' }}>
                    {t.icono && <i className={`bi ${t.icono} me-1`}></i>}{t.nombre}
                  </span>
                ))}
              </div>
            )}

            {/* Pintar por */}
            <div className="d-flex align-items-center gap-3 mt-2 pt-2 border-top flex-wrap">
              <span className="small fw-semibold text-muted">Pintar por</span>
              <div className="form-check form-check-inline mb-0">
                <input className="form-check-input" type="radio" name="pintarPor" id="pintarTipo"
                  checked={modoColor === 'tipo'} onChange={() => setModoColor('tipo')} />
                <label className="form-check-label small" htmlFor="pintarTipo">Tipo de Evento</label>
              </div>
              <div className="form-check form-check-inline mb-0">
                <input className="form-check-input" type="radio" name="pintarPor" id="pintarCong"
                  checked={modoColor === 'congregacion'} onChange={() => setModoColor('congregacion')} />
                <label className="form-check-label small" htmlFor="pintarCong">Congregación</label>
              </div>
              <div className="form-check form-check-inline mb-0">
                <input className="form-check-input" type="radio" name="pintarPor" id="pintarDesc"
                  checked={modoColor === 'descripcion'} onChange={() => setModoColor('descripcion')} />
                <label className="form-check-label small" htmlFor="pintarDesc">Descripción</label>
              </div>
              {modo === 'calendario' && vista === 'anio' && (
                <>
                  <div className="form-check form-check-inline mb-0 ms-1">
                    <input className="form-check-input" type="checkbox" id="anioMostrarTexto"
                      checked={anioMostrarTexto}
                      onChange={e => setAnioMostrarTexto(e.target.checked)} />
                    <label className="form-check-label small fw-semibold" htmlFor="anioMostrarTexto">
                      Mostrar Texto
                    </label>
                  </div>
                  <div className="d-flex align-items-center gap-1 ms-1">
                    <button type="button" className="btn btn-sm btn-outline-secondary px-1 py-0 lh-1"
                      title="Disminuir tamaño de texto de los eventos"
                      disabled={anioTamanoTexto <= 6}
                      onClick={() => setAnioTamanoTexto(n => Math.max(6, n - 1))}>
                      <i className="bi bi-eye" style={{ fontSize: 11 }}></i><sup style={{ fontSize: 9 }}>−</sup>
                    </button>
                    <button type="button" className="btn btn-sm btn-outline-secondary px-1 py-0 lh-1"
                      title="Aumentar tamaño de texto de los eventos"
                      disabled={anioTamanoTexto >= 16}
                      onClick={() => setAnioTamanoTexto(n => Math.min(16, n + 1))}>
                      <i className="bi bi-eye" style={{ fontSize: 13 }}></i><sup style={{ fontSize: 9 }}>+</sup>
                    </button>
                  </div>
                </>
              )}
              {hayFiltros && (
                <div className="d-flex align-items-center gap-2 ms-1">
                  <span className="border-start ps-3 small fw-semibold text-muted d-none d-md-inline"></span>
                  <SelectorColor value={colorPintar} onChange={abrirRepintar} />
                </div>
              )}
              {modo === 'listado' && (
                <div className="form-check form-check-inline mb-0 ms-1"
                  title={canEdit ? 'Editar directamente las filas visibles' : 'No tiene permiso para editar eventos'}>
                  <input className="form-check-input" type="checkbox" id="modoEdicion"
                    checked={modoEdicion} disabled={!canEdit}
                    onChange={e => setModoEdicion(e.target.checked)} />
                  <label className="form-check-label small fw-semibold" htmlFor="modoEdicion">
                    Modo Edición
                  </label>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Cuerpo */}
        <div className="card border-0 shadow-sm">
          {loading ? (
            <div className="card-body"><Spinner /></div>
          ) : modo === 'listado' ? (
            <Listado eventos={eventos} onEditar={abrirEditar} canEdit={canEdit} canDel={canDel}
              eliminar={eliminar} colorDe={colorDe} modoEdicion={modoEdicion}
              tipos={tipos} areas={areas} congregaciones={congregaciones}
              onGuardar={guardarEdicion} puedeBloquear={puedeBloquear}
              onBloquear={toggleBloqueo}
              onBloquearMasivo={puedeBloquear ? abrirBloqueoMasivo : null} />
          ) : vista === 'anio' ? (
            <MarcoAnio size={tamanoAnio} onChangeSize={setTamanoAnio} minSize={minAnio}>
              <VistaAnio fecha={fecha} porDia={porDia} abrirNuevo={abrirNuevo} canAdd={canAdd}
                onEditar={abrirEditar}
                colorDe={colorDe}
                mesesPorFila={mesesPorFila}
                eventosDiaTooltip={eventosDiaTooltip}
                onClicDia={clickDia}
                mostrarTexto={anioMostrarTexto}
                tamanoTexto={anioTamanoTexto}
                onVerMes={(m) => { setFecha(new Date(fecha.getFullYear(), m, 1)); setVista('mes'); }} />
            </MarcoAnio>
          ) : vista === 'mes' ? (
            <VistaMes fecha={fecha} porDia={porDia} celdaDia={celdaDia}
              onVerSemana={(d) => { setFecha(d); setVista('semana'); }} />
          ) : vista === 'semana' ? (
            <VistaSemana fecha={fecha} porDia={porDia} chip={chip} abrirNuevo={abrirNuevo}
              canAdd={canAdd}
              onVerDia={(d) => { setFecha(d); setVista('dia'); }}
              onDrop={onDrop} canMover={canMover} destinoArrastre={arrastreTactil?.destino} />
          ) : (
            <VistaDia fecha={fecha} eventos={porDia[iso(fecha)] || []}
              abrirNuevo={abrirNuevo} onEditar={abrirEditar} canAdd={canAdd}
              onDrop={onDrop} canMover={canMover} colorDe={colorDe} />
          )}
        </div>
      </div>

      {/* Modal evento */}
      {modal && (
        <div className="modal d-block" style={{ background: 'rgba(0,0,0,0.6)', zIndex: 1060 }}
          onClick={e => { if (e.target === e.currentTarget) setModal(false); }}>
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content shadow">
              <div className="modal-header bg-success text-white">
                <h5 className="modal-title">
                  <i className="bi bi-calendar2-event me-2"></i>
                  {editando ? 'Editar evento' : 'Nuevo evento'}
                </h5>
                <button className="btn-close btn-close-white" onClick={() => setModal(false)}></button>
              </div>
              <form onSubmit={guardar}>
                <div className="modal-body">
                  {bloqueado && (
                    <div className="alert alert-warning py-2 small mb-3">
                      <i className="bi bi-lock-fill me-1"></i>
                      Este evento está <strong>bloqueado</strong>: no se puede editar ni mover de fecha.
                      {puedeBloquear && ' Desmarque «Evento bloqueado» para habilitar la edición.'}
                    </div>
                  )}
                  <div className="row g-3">
                    <div className="col-md-4">
                      <label className="form-label small fw-semibold">Fecha <span className="text-danger">*</span></label>
                      <input type="date" className="form-control" required value={form.fecha}
                        disabled={deshabilitarCampos}
                        onChange={e => setForm(f => ({ ...f, fecha: e.target.value }))} />
                    </div>
                    <div className="col-md-3">
                      <label className="form-label small fw-semibold">Hora <span className="text-danger">*</span></label>
                      <input type="time" className="form-control" required value={form.hora}
                        disabled={deshabilitarCampos}
                        onChange={e => setForm(f => ({ ...f, hora: e.target.value }))} />
                    </div>
                    <div className="col-md-5">
                      <label className="form-label small fw-semibold">Tipo <span className="text-danger">*</span></label>
                      <div className="input-group">
                        <select className="form-select" required value={form.tipo_evento}
                          disabled={deshabilitarCampos}
                          onChange={e => setForm(f => ({ ...f, tipo_evento: e.target.value }))}>
                          <option value="">Seleccione…</option>
                          {tipos.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                        </select>
                        <button type="button" className="btn btn-outline-secondary" title="Refrescar tipos"
                          disabled={deshabilitarCampos}
                          onClick={recargarTipos}>
                          <i className="bi bi-arrow-clockwise"></i>
                        </button>
                      </div>
                    </div>
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold">Área <span className="text-danger">*</span></label>
                      <div className="input-group">
                        <input className="form-control font-monospace" required readOnly value={form.area}
                          placeholder="Código" />
                        <button type="button" className="btn btn-outline-success" disabled={deshabilitarCampos}
                          onClick={() => setSelectorArea(true)}>
                          <i className="bi bi-search"></i>
                        </button>
                      </div>
                      {form.area && <div className="form-text">{nombreArea(form.area)}</div>}
                    </div>
                    <div className="col-md-6">
                      <label className="form-label small fw-semibold">Congregación <span className="text-danger">*</span></label>
                      <div className="input-group">
                        <input className="form-control font-monospace" required readOnly value={form.congregacion}
                          placeholder="Código" />
                        <button type="button" className="btn btn-outline-success" disabled={deshabilitarCampos}
                          onClick={() => setSelectorCong(true)}>
                          <i className="bi bi-search"></i>
                        </button>
                      </div>
                      {form.congregacion && <div className="form-text">{nombreCong(form.congregacion)}</div>}
                    </div>
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Descripción <span className="text-danger">*</span></label>
                      <input className="form-control" maxLength={50} required value={form.descripcion}
                        disabled={deshabilitarCampos}
                        placeholder="Ej: Culto de adoración"
                        onChange={e => setForm(f => ({ ...f, descripcion: e.target.value }))} />
                    </div>
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Color</label>
                      <div className="d-flex align-items-center gap-2 flex-wrap">
                        {COLORES.map(c => (
                          <button key={c} type="button"
                            className="btn btn-sm rounded-circle p-0 border" disabled={deshabilitarCampos}
                            style={{ width: 28, height: 28, background: c,
                                     boxShadow: form.color === c ? '0 0 0 3px rgba(0,0,0,0.25)' : 'none' }}
                            onClick={() => setForm(f => ({ ...f, color: c }))} />
                        ))}
                        <input type="color" value={form.color} style={{ width: 40, height: 30 }}
                          disabled={deshabilitarCampos}
                          onChange={e => setForm(f => ({ ...f, color: e.target.value }))} />
                      </div>
                      <div className="form-text">Se usa al pintar por "Descripción" en la agenda.</div>
                    </div>
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Comentarios</label>
                      <textarea className="form-control" rows={2} value={form.comentarios}
                        disabled={deshabilitarCampos}
                        placeholder="Comentarios adicionales"
                        onChange={e => setForm(f => ({ ...f, comentarios: e.target.value }))} />
                    </div>
                    <div className="col-12">
                      <div className="form-check">
                        <input className="form-check-input" type="checkbox" id="swBloqueado"
                          checked={!!form.SwBloqueado} disabled={!puedeBloquear}
                          onChange={e => setForm(f => ({ ...f, SwBloqueado: e.target.checked }))} />
                        <label className="form-check-label small fw-semibold" htmlFor="swBloqueado">
                          <i className="bi bi-lock me-1"></i>Evento bloqueado
                        </label>
                        <div className="form-text">
                          Los eventos bloqueados no se pueden editar, mover ni arrastrar a otra fecha.
                        </div>
                      </div>
                    </div>

                    {/* Recurrencia */}
                    <div className="col-12">
                      <div className="form-check">
                        <input className="form-check-input" type="checkbox" id="repetir"
                          checked={form.repetir} disabled={deshabilitarCampos}
                          onChange={e => setForm(f => ({ ...f, repetir: e.target.checked }))} />
                        <label className="form-check-label small fw-semibold" htmlFor="repetir">
                          <i className="bi bi-arrow-repeat me-1"></i>Repetir evento (recurrencia)
                        </label>
                      </div>
                    </div>
                    {form.repetir && (
                      <div className="col-12">
                        <div className="border rounded p-2 bg-light">
                          <div className="row g-2">
                            <div className="col-md-4">
                              <label className="form-label small fw-semibold mb-1">Frecuencia</label>
                              <select className="form-select form-select-sm" value={form.recurrencia.tipo}
                                onChange={e => setForm(f => ({ ...f, recurrencia: { ...f.recurrencia, tipo: e.target.value } }))}>
                                <option value="diaria">Diaria</option>
                                <option value="semanal">Semanal</option>
                                <option value="mensual">Mensual</option>
                                <option value="anual">Anual</option>
                                <option value="nsemana">Día de semana del mes</option>
                                <option value="cada">Cada</option>
                              </select>
                            </div>

                            {form.recurrencia.tipo === 'diaria' && (
                              <div className="col-md-4">
                                <label className="form-label small fw-semibold mb-1">Cada N días</label>
                                <input type="number" min="1" className="form-control form-control-sm"
                                  value={form.recurrencia.intervalo}
                                  onChange={e => setForm(f => ({ ...f, recurrencia: { ...f.recurrencia, intervalo: Number(e.target.value) } }))} />
                              </div>
                            )}
                            {form.recurrencia.tipo === 'mensual' && (
                              <div className="col-md-4">
                                <label className="form-label small fw-semibold mb-1">Día del mes</label>
                                <input type="number" min="1" max="31" className="form-control form-control-sm"
                                  value={form.recurrencia.dia_mes}
                                  onChange={e => setForm(f => ({ ...f, recurrencia: { ...f.recurrencia, dia_mes: Number(e.target.value) } }))} />
                              </div>
                            )}

                            {form.recurrencia.tipo === 'semanal' && (
                              <div className="col-12">
                                <label className="form-label small fw-semibold mb-1">Días de la semana</label>
                                <div className="d-flex flex-wrap gap-1">
                                  {DIAS_SEMANA.map(ds => {
                                    const activo = form.recurrencia.dias_semana.includes(ds.v);
                                    const toggle = () => setForm(f => ({
                                      ...f,
                                      recurrencia: {
                                        ...f.recurrencia,
                                        dias_semana: activo
                                          ? f.recurrencia.dias_semana.filter(x => x !== ds.v)
                                          : [...f.recurrencia.dias_semana, ds.v],
                                      },
                                    }));
                                    return (
                                      <button key={ds.v} type="button"
                                        className={`btn btn-sm ${activo ? 'btn-success' : 'btn-outline-secondary'}`}
                                        onClick={toggle}>{ds.l}</button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {form.recurrencia.tipo === 'nsemana' && (
                              <>
                                <div className="col-12">
                                  <label className="form-label small fw-semibold mb-1">Día de la semana</label>
                                  <select className="form-select form-select-sm" value={form.recurrencia.dia_semana}
                                    onChange={e => setForm(f => ({ ...f, recurrencia: { ...f.recurrencia, dia_semana: Number(e.target.value) } }))}>
                                    {DIAS_SEMANA.map(ds => <option key={ds.v} value={ds.v}>{ds.l}</option>)}
                                  </select>
                                </div>
                                <div className="col-12">
                                  <label className="form-label small fw-semibold mb-1">Ocurrencias en el mes</label>
                                  <div className="d-flex flex-wrap gap-1">
                                    {ORDINALES.map(o => {
                                      const activo = form.recurrencia.ordinales.includes(o.v);
                                      const toggle = () => setForm(f => ({
                                        ...f,
                                        recurrencia: {
                                          ...f.recurrencia,
                                          ordinales: activo
                                            ? f.recurrencia.ordinales.filter(x => x !== o.v)
                                            : [...f.recurrencia.ordinales, o.v],
                                        },
                                      }));
                                      return (
                                        <button key={o.v} type="button"
                                          className={`btn btn-sm ${activo ? 'btn-success' : 'btn-outline-secondary'}`}
                                          onClick={toggle}>{o.l}</button>
                                      );
                                    })}
                                  </div>
                                  <div className="form-text">Ej: 2º y 4º martes, 5º viernes (solo cuando exista) o Último miércoles.</div>
                                </div>
                              </>
                            )}

                            {form.recurrencia.tipo === 'cada' && (
                              <div className="col-12">
                                <label className="form-label small fw-semibold mb-1">Repetir cada</label>
                                <div className="d-flex align-items-center gap-3 flex-wrap">
                                  <input type="number" min="1" className="form-control form-control-sm"
                                    style={{ width: 90 }} value={form.recurrencia.cada_n}
                                    onChange={e => setForm(f => ({
                                      ...f,
                                      recurrencia: { ...f.recurrencia, cada_n: Number(e.target.value) },
                                    }))} />
                                  {[['dias', 'Días'], ['semanas', 'Semanas'], ['meses', 'Meses']].map(([v, l]) => (
                                    <div className="form-check form-check-inline mb-0" key={v}>
                                      <input className="form-check-input" type="radio" name="cadaUnidad"
                                        id={`cada_${v}`} checked={form.recurrencia.cada_unidad === v}
                                        onChange={() => setForm(f => ({
                                          ...f,
                                          recurrencia: { ...f.recurrencia, cada_unidad: v },
                                        }))} />
                                      <label className="form-check-label small" htmlFor={`cada_${v}`}>{l}</label>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            <div className="col-12 border-top pt-2 mt-1">
                              <label className="form-label small fw-semibold mb-1">Fin de la serie</label>
                              <div className="d-flex gap-3 align-items-center flex-wrap">
                                <div className="form-check">
                                  <input className="form-check-input" type="radio" id="finOcc" name="fin"
                                    checked={form.recurrencia.fin_tipo === 'ocurrencias'}
                                    onChange={() => setForm(f => ({ ...f, recurrencia: { ...f.recurrencia, fin_tipo: 'ocurrencias' } }))} />
                                  <label className="form-check-label small" htmlFor="finOcc">Nº de ocurrencias</label>
                                </div>
                                <div className="form-check">
                                  <input className="form-check-input" type="radio" id="finFecha" name="fin"
                                    checked={form.recurrencia.fin_tipo === 'fecha'}
                                    onChange={() => setForm(f => ({ ...f, recurrencia: { ...f.recurrencia, fin_tipo: 'fecha' } }))} />
                                  <label className="form-check-label small" htmlFor="finFecha">Hasta fecha</label>
                                </div>
                                {form.recurrencia.fin_tipo === 'ocurrencias' ? (
                                  <input type="number" min="1" className="form-control form-control-sm" style={{ width: 90 }}
                                    value={form.recurrencia.n}
                                    onChange={e => setForm(f => ({ ...f, recurrencia: { ...f.recurrencia, n: Number(e.target.value) } }))} />
                                ) : (
                                  <input type="date" className="form-control form-control-sm" style={{ width: 160 }}
                                    value={form.recurrencia.hasta}
                                    onChange={e => setForm(f => ({ ...f, recurrencia: { ...f.recurrencia, hasta: e.target.value } }))} />
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                <div className="modal-footer">
                  {editando && (canAdd || canDel) && !bloqueado && (
                    <div className="me-auto d-flex gap-2">
                      {canAdd && (
                        <button type="button" className="btn btn-outline-primary" onClick={() => abrirDuplicar(editando)}>
                          <i className="bi bi-copy me-1"></i>Duplicar
                        </button>
                      )}
                      {canDel && (
                        <button type="button" className="btn btn-outline-danger" onClick={() => eliminar(editando)}>
                          <i className="bi bi-trash me-1"></i>Eliminar
                        </button>
                      )}
                    </div>
                  )}
                  <button type="button" className="btn btn-outline-secondary" onClick={() => setModal(false)}>Cancelar</button>
                  <button type="submit" className="btn btn-success"
                    disabled={saving || (editando && !canEdit && !puedeBloquear) || (bloqueado && form.SwBloqueado)}>
                    {saving ? 'Guardando...'
                      : bloqueado && !form.SwBloqueado ? 'Desbloquear'
                      : editando ? 'Actualizar' : 'Crear'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      <SelectorAreaTrabajo
        abierto={selectorArea}
        codigoInicial={form.area}
        onCerrar={() => setSelectorArea(false)}
        onElegir={a => setForm(f => ({ ...f, area: a.codigo_area }))} />

      <SelectorCongregacion
        abierto={selectorCong}
        codigoInicial={form.congregacion}
        onCerrar={() => setSelectorCong(false)}
        onElegir={c => setForm(f => ({ ...f, congregacion: c.codigo }))} />

      <ModalDuplicar
        dup={dup}
        onToggle={toggleDupDia}
        onConfirm={confirmarDuplicar}
        onCerrar={() => setDup(p => ({ ...p, open: false }))}
        onPrevMes={() => setDup(p => ({ ...p, mes: addMonths(p.mes, -1) }))}
        onNextMes={() => setDup(p => ({ ...p, mes: addMonths(p.mes, 1) }))} />

      {/* Modal confirmar repintado en grupo */}
      {repintar.open && (
        <div className="modal d-block" style={{ background: 'rgba(0,0,0,0.6)', zIndex: 1070 }}
          onClick={e => { if (e.target === e.currentTarget && !repintar.aplicando) cancelarRepintar(); }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content shadow">
              <div className="modal-header bg-warning text-dark">
                <h5 className="modal-title">
                  <i className="bi bi-palette me-2"></i>Repintar eventos en grupo
                </h5>
                <button className="btn-close" disabled={repintar.aplicando} onClick={cancelarRepintar}></button>
              </div>
              <div className="modal-body">
                <p className="mb-2">
                  Se repintarán <strong>todos los eventos que cumplan los filtros activos</strong> (todas las fechas):
                </p>
                <ul className="small text-muted mb-3">
                  {filtroTipo.length > 0 && <li>Tipo: {filtroTipo.map(id => tipos.find(t => t.id === id)?.nombre || id).join(', ')}</li>}
                  {filtroArea.length > 0 && <li>Área: {filtroArea.map(c => areas.find(a => a.codigo_area === c)?.nombre_area || c).join(', ')}</li>}
                  {filtroCong.length > 0 && <li>Congregación: {filtroCong.map(c => congregaciones.find(x => x.codigo === c)?.nombre || c).join(', ')}</li>}
                  {filtroDescripcion.trim() && <li>Descripción contiene: “{filtroDescripcion.trim()}”</li>}
                </ul>
                <div className="d-flex align-items-center gap-2 mb-2">
                  <span>Nuevo color:</span>
                  <span className="rounded border" style={{ width: 20, height: 20, background: repintar.color }}></span>
                  <code>{repintar.color}</code>
                </div>
                {repintar.cargando ? (
                  <div className="text-muted small"><Spinner /> Calculando…</div>
                ) : (
                  <div className="alert alert-warning py-2 small mb-0">
                    Se repintarán <strong>{repintar.total}</strong> evento(s). Esta acción es en grupo.
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline-secondary" disabled={repintar.aplicando}
                  onClick={cancelarRepintar}>Cancelar</button>
                <button type="button" className="btn btn-warning" disabled={repintar.aplicando || repintar.cargando || repintar.total === 0}
                  onClick={confirmarRepintar}>
                  {repintar.aplicando ? 'Aplicando…' : 'Repintar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal bloquear / desbloquear en grupo según filtros */}
      {bloqMasivo.open && (
        <div className="modal d-block" style={{ background: 'rgba(0,0,0,0.6)', zIndex: 1070 }}
          onClick={e => { if (e.target === e.currentTarget && !bloqMasivo.aplicando) setBloqMasivo(m => ({ ...m, open: false })); }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content shadow">
              <div className="modal-header bg-dark text-white">
                <h5 className="modal-title">
                  <i className="bi bi-lock-fill me-2"></i>Bloqueo masivo de eventos
                </h5>
                <button className="btn-close btn-close-white" disabled={bloqMasivo.aplicando}
                  onClick={() => setBloqMasivo(m => ({ ...m, open: false }))}></button>
              </div>
              <div className="modal-body">
                <p className="mb-2">
                 Se aplicará a <strong>todos los eventos que cumplan los filtros activos</strong> (todas las fechas):
                </p>
                <ul className="small text-muted mb-3">
                  {filtroTipo.length > 0 && <li>Tipo: {filtroTipo.map(id => tipos.find(t => t.id === id)?.nombre || id).join(', ')}</li>}
                  {filtroArea.length > 0 && <li>Área: {filtroArea.map(c => areas.find(a => a.codigo_area === c)?.nombre_area || c).join(', ')}</li>}
                  {filtroCong.length > 0 && <li>Congregación: {filtroCong.map(c => congregaciones.find(x => x.codigo === c)?.nombre || c).join(', ')}</li>}
                  {filtroDescripcion.trim() && <li>Descripción contiene: “{filtroDescripcion.trim()}”</li>}
                </ul>
                {bloqMasivo.cargando ? (
                  <div className="text-muted small"><Spinner /> Calculando…</div>
                ) : (
                  <div className="alert alert-warning py-2 small mb-0">
                    Alcance: <strong>{bloqMasivo.total}</strong> evento(s).
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline-secondary" disabled={bloqMasivo.aplicando}
                  onClick={() => setBloqMasivo(m => ({ ...m, open: false }))}>Cancelar</button>
                <button type="button" className="btn btn-outline-success"
                  disabled={bloqMasivo.aplicando || bloqMasivo.cargando || bloqMasivo.total === 0}
                  onClick={() => aplicarBloqueoMasivo(false)}>
                  <i className="bi bi-unlock me-1"></i>Desbloquear
                </button>
                <button type="button" className="btn btn-warning"
                  disabled={bloqMasivo.aplicando || bloqMasivo.cargando || bloqMasivo.total === 0}
                  onClick={() => aplicarBloqueoMasivo(true)}>
                  <i className="bi bi-lock-fill me-1"></i>Bloquear
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {arrastreTactil && (
        <div className="position-fixed text-white small rounded px-2 py-1 shadow"
          style={{
            left: arrastreTactil.x + 12, top: arrastreTactil.y + 12,
            zIndex: 2000, pointerEvents: 'none', maxWidth: 260,
            background: colorDe(arrastreTactil.evento), opacity: 0.9,
          }}>
          <i className="bi bi-arrows-move me-1"></i>
          {fmtHora(arrastreTactil.evento.hora)} {arrastreTactil.evento.descripcion}
        </div>
      )}

      <TooltipDia tip={tipDia} eventos={tipDia ? porDia[tipDia.fecha] || [] : []}
        colorDe={colorDe} onCerrar={cerrarTooltip} onEditar={abrirEditar} />
    </MainLayout>
  );
}

// ── Marco redimensionable de los 12 meses ───────────────────────────────────
function MarcoAnio({ size, onChangeSize, minSize, children }) {
  const frameRef = useRef(null);
  const arrastre = useRef(null);
  const minW = minSize?.w || 340;
  const minH = minSize?.h || 240;

  const iniciar = (e, esquina) => {
    e.preventDefault();
    e.stopPropagation();
    const r = frameRef.current.getBoundingClientRect();
    arrastre.current = { x: e.clientX, y: e.clientY, w: r.width, h: r.height, esquina };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const mover = (e) => {
    const a = arrastre.current;
    if (!a) return;
    const maxW = Math.max(minW + 300, (frameRef.current?.parentElement?.clientWidth || window.innerWidth) + 500);
    const maxH = Math.max(minH + 400, window.innerHeight * 2);
    const w = Math.min(Math.max(minW, a.w + e.clientX - a.x), maxW);
    const deltaH = a.esquina === 'top-right' ? -(e.clientY - a.y) : (e.clientY - a.y);
    const h = Math.min(Math.max(minH, a.h + deltaH), maxH);
    onChangeSize({ w: Math.round(w), h: Math.round(h) });
  };
  const terminar = (e) => {
    if (!arrastre.current) return;
    arrastre.current = null;
    try { e.currentTarget.releasePointerCapture?.(e.pointerId); } catch (_) { /* ignore */ }
  };

  return (
    <div style={{ overflow: 'auto', padding: 8 }}>
      <div ref={frameRef}
        style={{
          position: 'relative',
          width: size ? Math.max(size.w, minW) : '100%',
          height: size ? Math.max(size.h, minH) : 'auto',
          minWidth: minW, minHeight: minH,
          border: '1px dashed #ced4da', borderRadius: 6, padding: 4,
        }}>
        {children}
        {[
          { esquina: 'bottom-right', top: undefined, bottom: 0,
            cursor: 'nwse-resize', radii: { borderBottomRightRadius: 5, borderTopLeftRadius: 6 } },
          { esquina: 'top-right', top: 0, bottom: undefined,
            cursor: 'nesw-resize', radii: { borderTopRightRadius: 5, borderBottomLeftRadius: 6 } },
        ].map(h => (
          <div key={h.esquina}
            onPointerDown={e => iniciar(e, h.esquina)}
            onPointerMove={mover}
            onPointerUp={terminar}
            onPointerCancel={terminar}
            onDoubleClick={() => onChangeSize(null)}
            title="Arrastre para ampliar o cerrar los meses (doble clic para restablecer)"
            style={{
              position: 'absolute', right: 0, top: h.top, bottom: h.bottom,
              width: 22, height: 22, cursor: h.cursor, touchAction: 'none', zIndex: 5,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: '#e9ecef', border: '1px solid #ced4da', ...h.radii,
            }}>
            <i className="bi bi-arrows-angle-expand" style={{ fontSize: 11, color: '#6c757d' }}></i>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Tooltip con la lista de eventos del día ──────────────────────────────────
function TooltipDia({ tip, eventos, colorDe, onCerrar, onEditar }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!tip || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const pad = 10;
    let left = tip.x + 14;
    let top = tip.y + 14;
    if (left + r.width > window.innerWidth - pad) left = Math.max(pad, tip.x - r.width - 14);
    if (top + r.height > window.innerHeight - pad) top = Math.max(pad, tip.y - r.height - 14);
    setPos({ left, top });
  }, [tip]);

  if (!tip) return null;
  const [y, m, d] = tip.fecha.split('-').map(Number);
  const fechaObj = new Date(y, m - 1, d);
  const diaNombre = DIAS[(fechaObj.getDay() + 6) % 7];
  const tituloFecha = `${diaNombre} ${d} de ${MESES[m - 1]} de ${y}`;
  const lista = eventos || [];

  return (
    <div ref={ref}
      className="card shadow-lg border"
      style={{
        position: 'fixed', left: pos.left, top: pos.top, zIndex: 2050,
        width: 'min(320px, calc(100vw - 20px))', maxHeight: '60vh', overflowY: 'auto',
        pointerEvents: tip.tactil ? 'auto' : 'none',
      }}
      onPointerDown={tip.tactil ? (e) => e.stopPropagation() : undefined}>
      <div className="card-header py-1 px-2 d-flex justify-content-between align-items-center bg-dark text-white">
        <span className="small fw-semibold">{tituloFecha}</span>
        {tip.tactil ? (
          <button type="button" className="btn btn-sm p-0 text-white" onClick={onCerrar} title="Cerrar">
            <i className="bi bi-x-lg"></i>
          </button>
        ) : <span className="badge text-bg-secondary">{lista.length} evento(s)</span>}
      </div>
      <div className="card-body p-2">
        {!tip.tactil && <div className="small text-muted mb-1">{lista.length} evento(s)</div>}
        {lista.length === 0 ? (
          <div className="small text-muted text-center py-2">Sin eventos para este día</div>
        ) : (
          <div className="d-flex flex-column gap-1">
            {lista.map(ev => (
              <div key={ev.id} className="d-flex align-items-start gap-2 small"
                style={{ cursor: 'pointer' }}
                onClick={() => { onCerrar(); onEditar(ev); }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: colorDe(ev),
                  flex: '0 0 auto', marginTop: 4 }} />
                <div className="min-w-0 flex-fill">
                  <span className="fw-semibold font-monospace">{fmtHora(ev.hora)}</span>{' '}
                  {ev.SwBloqueado && <i className="bi bi-lock-fill text-warning me-1" title="Bloqueado"></i>}
                  <span>{ev.descripcion}</span>
                  {(ev.area_nombre || ev.congregacion_nombre) && (
                    <div className="text-muted" style={{ fontSize: 11 }}>
                      {[ev.area_nombre, ev.congregacion_nombre].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Selector de color compacto (paleta + color nativo) ─────────────────────
function SelectorColor({ value, onChange }) {
  const [abierto, setAbierto] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const cerrar = (e) => { if (ref.current && !ref.current.contains(e.target)) setAbierto(false); };
    document.addEventListener('mousedown', cerrar);
    return () => document.removeEventListener('mousedown', cerrar);
  }, []);

  return (
    <div ref={ref} className="position-relative d-flex align-items-center gap-2">
      <span className="small fw-semibold text-muted">Pintar Con:</span>
      <div className="form-control form-control-sm d-flex align-items-center gap-2"
        style={{ cursor: 'pointer', width: 90, height: '31px' }}
        onClick={() => setAbierto(a => !a)} title="Elegir color para repintar en grupo">
        {value
          ? <span className="rounded border" style={{ width: 14, height: 14, background: value }}></span>
          : <span className="text-muted small">—</span>}
        <i className="bi bi-caret-down-fill ms-auto small text-muted"></i>
      </div>
      {abierto && (
        <div className="dropdown-menu show p-2" style={{ zIndex: 1080 }}>
          <div className="d-flex flex-wrap gap-1" style={{ width: 176 }}>
            {COLORES.map(c => (
              <button key={c} type="button"
                className="btn p-0 border rounded"
                style={{ width: 24, height: 24, background: c,
                         boxShadow: value === c ? '0 0 0 3px rgba(0,0,0,0.25)' : 'none' }}
                title={c}
                onClick={() => { setAbierto(false); onChange(c); }} />
            ))}
            <input type="color" value={value || COLOR_DEFECTO}
              style={{ width: 24, height: 24, padding: 0, border: '1px solid #ced4da', background: 'none' }}
              title="Color personalizado"
              onChange={e => onChange(e.target.value)} />
          </div>
        </div>
      )}
    </div>
  );
}

// ── Subcomponentes de vista ────────────────────────────────────────────────

const CAMPOS_EDITABLES = [
  'fecha', 'hora', 'tipo_evento', 'area', 'congregacion', 'descripcion', 'comentarios',
];

function mensajeErrorEvento(err) {
  const data = err.response?.data;
  if (typeof data === 'string') return data;
  if (data?.detail) return data.detail;
  const primero = data && Object.values(data)[0];
  if (Array.isArray(primero)) return primero[0];
  return primero || 'No se pudo guardar el evento';
}

function Listado({ eventos, onEditar, canEdit, canDel, eliminar, colorDe,
  modoEdicion, tipos, areas, congregaciones, onGuardar, puedeBloquear, onBloquear,
  onBloquearMasivo }) {
  const [orden, setOrden] = useState({ campo: 'fecha', direccion: 'asc' });
  const [borradores, setBorradores] = useState({});
  const [guardando, setGuardando] = useState(new Set());
  const [errores, setErrores] = useState({});
  const sucios = useRef({});

  // Conserva cambios aún no guardados cuando otra fila termina de actualizarse.
  useEffect(() => {
    setBorradores(prev => Object.fromEntries(eventos.map(ev => {
      const actual = prev[ev.id] || {};
      const combinado = { ...ev };
      (sucios.current[ev.id] || new Set()).forEach(campo => {
        if (campo in actual) combinado[campo] = actual[campo];
      });
      return [ev.id, combinado];
    })));
  }, [eventos]);

  const filas = useMemo(() => {
    const valorOrden = (ev) => ({
      fecha: `${ev.fecha || ''}${ev.hora || ''}`,
      hora: ev.hora || '',
      tipo: ev.tipo_evento_nombre || '',
      area: ev.area_nombre || ev.area || '',
      congregacion: ev.congregacion_nombre || ev.congregacion || '',
      descripcion: ev.descripcion || '',
      comentarios: ev.comentarios || '',
    }[orden.campo]);
    const signo = orden.direccion === 'asc' ? 1 : -1;
    return eventos.map(ev => ({ ...ev, ...(borradores[ev.id] || {}) })).sort((a, b) => {
      const resultado = String(valorOrden(a) ?? '').localeCompare(
        String(valorOrden(b) ?? ''), 'es', { numeric: true, sensitivity: 'base' });
      if (resultado) return signo * resultado;
      return `${a.fecha}${a.hora}${a.id}`.localeCompare(`${b.fecha}${b.hora}${b.id}`);
    });
  }, [eventos, borradores, orden]);

  const cambiarOrden = (campo) => setOrden(prev => ({
    campo,
    direccion: prev.campo === campo && prev.direccion === 'asc' ? 'desc' : 'asc',
  }));

  const encabezado = (campo, etiqueta) => (
    <th className="text-nowrap">
      <button type="button" onClick={() => cambiarOrden(campo)}
        className="btn btn-link btn-sm text-white text-decoration-none fw-semibold p-0"
        title={`Ordenar por ${etiqueta}`}>
        {etiqueta}
        <i className={`bi ms-1 ${orden.campo === campo
          ? (orden.direccion === 'asc' ? 'bi-caret-up-fill' : 'bi-caret-down-fill')
          : 'bi-arrow-down-up opacity-50'}`}></i>
      </button>
    </th>
  );

  const marcarGuardando = (ids, activo) => setGuardando(prev => {
    const siguiente = new Set(prev);
    ids.forEach(id => activo ? siguiente.add(id) : siguiente.delete(id));
    return siguiente;
  });

  const cambiar = (id, campo, valor) => {
    if (!sucios.current[id]) sucios.current[id] = new Set();
    sucios.current[id].add(campo);
    setBorradores(prev => ({
      ...prev,
      [id]: { ...(prev[id] || eventos.find(ev => ev.id === id)), [campo]: valor },
    }));
    setErrores(prev => ({ ...prev, [id]: '' }));
  };

  const guardarCelda = async (fila, campo) => {
    const { id } = fila;
    const valor = fila[campo] ?? '';
    const original = eventos.find(ev => ev.id === id);
    const valorOriginal = campo === 'hora' ? fmtHora(original?.hora) : (original?.[campo] ?? '');
    if (String(valor) === String(valorOriginal)) {
      sucios.current[id]?.delete(campo);
      return;
    }
    if (campo !== 'comentarios' && !String(valor).trim()) {
      const msg = 'Este campo es obligatorio.';
      setErrores(prev => ({ ...prev, [id]: msg }));
      toast.error(msg);
      return;
    }

    marcarGuardando([id], true);
    try {
      const data = await onGuardar(id, { [campo]: valor });
      setBorradores(prev => {
        const actual = prev[id];
        if (!actual || actual[campo] !== valor) return prev;
        sucios.current[id]?.delete(campo);
        return { ...prev, [id]: { ...actual, ...data } };
      });
      setErrores(prev => ({ ...prev, [id]: '' }));
    } catch (err) {
      const msg = mensajeErrorEvento(err);
      setErrores(prev => ({ ...prev, [id]: msg }));
      toast.error(msg);
    } finally {
      marcarGuardando([id], false);
    }
  };

  const rellenarAbajo = async (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'd') return;
    const campo = e.target.dataset.campo;
    const id = e.target.closest('tr')?.dataset.id;
    if (!CAMPOS_EDITABLES.includes(campo) || !id) return;
    e.preventDefault();

    const pos = filas.findIndex(ev => String(ev.id) === String(id));
    if (pos < 0) return;
    const valor = filas[pos][campo] ?? '';
    const destino = filas.slice(pos + 1).filter(ev =>
      !ev.SwBloqueado && String(ev[campo] ?? '') !== String(valor));
    if (!destino.length) {
      toast.info('No hay filas diferentes debajo para copiar');
      return;
    }

    const ids = destino.map(ev => ev.id);
    destino.forEach(ev => {
      if (!sucios.current[ev.id]) sucios.current[ev.id] = new Set();
      sucios.current[ev.id].add(campo);
    });
    setBorradores(prev => {
      const siguiente = { ...prev };
      destino.forEach(ev => {
        siguiente[ev.id] = { ...(siguiente[ev.id] || ev), [campo]: valor };
      });
      return siguiente;
    });

    marcarGuardando(ids, true);
    const resultados = await Promise.allSettled(destino.map(ev => onGuardar(ev.id, { [campo]: valor })));
    const correctos = resultados.filter(r => r.status === 'fulfilled').length;
    const nuevosErrores = {};
    resultados.forEach((resultado, i) => {
      nuevosErrores[destino[i].id] = resultado.status === 'fulfilled'
        ? '' : mensajeErrorEvento(resultado.reason);
    });
    setBorradores(prev => {
      const siguiente = { ...prev };
      resultados.forEach((resultado, i) => {
        if (resultado.status !== 'fulfilled') return;
        const ev = destino[i];
        if (siguiente[ev.id]?.[campo] === valor) {
          sucios.current[ev.id]?.delete(campo);
          siguiente[ev.id] = { ...siguiente[ev.id], ...resultado.value };
        }
      });
      return siguiente;
    });
    setErrores(prev => ({ ...prev, ...nuevosErrores }));
    marcarGuardando(ids, false);

    const fallidos = resultados.length - correctos;
    if (fallidos) toast.error(`Copiado: ${correctos} guardada(s), ${fallidos} con error`);
    else toast.success(`Copiado y guardado en ${correctos} fila(s)`);
  };

  const propsEdicion = (fila, campo) => ({
    'data-campo': campo,
    disabled: guardando.has(fila.id) || !!fila.SwBloqueado,
    onChange: e => cambiar(fila.id, campo, e.target.value),
    onBlur: () => guardarCelda(fila, campo),
    onKeyDown: e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.currentTarget.blur();
      }
    },
  });

  if (!filas.length) {
    return <div className="card-body"><EmptyState icon="bi-calendar2-x" title="Sin eventos"
      subtitle="No hay eventos en el rango seleccionado" /></div>;
  }
  return (
    <div className="table-responsive" onKeyDown={modoEdicion ? rellenarAbajo : undefined}>
      {modoEdicion && (
        <div className="small text-muted px-3 py-2 border-bottom">
          <i className="bi bi-info-circle me-1"></i>
          Los cambios se guardan al salir de la celda. <kbd>Ctrl</kbd>+<kbd>D</kbd> copia la columna
          desde el foco hacia abajo en todas las filas visibles.
        </div>
      )}
      <table className="table table-hover table-sm mb-0 align-middle"
        style={modoEdicion ? { minWidth: 1180 } : undefined}>
        <thead className="table-dark">
          <tr>
            {encabezado('fecha', 'Fecha')}{encabezado('hora', 'Hora')}
            {encabezado('tipo', 'Tipo')}{encabezado('area', 'Área')}
            {encabezado('congregacion', 'Congregación')}
            {encabezado('descripcion', 'Descripción')}{encabezado('comentarios', 'Comentarios')}
            <th className="text-center text-nowrap">
              Acciones
              {onBloquearMasivo && (
                <button type="button" className="btn btn-sm p-0 ms-2 text-warning"
                  title="Bloquear o desbloquear masivamente según los filtros seleccionados"
                  onClick={onBloquearMasivo}>
                  <i className="bi bi-lock-fill"></i>
                </button>
              )}
            </th>
          </tr>
        </thead>
        <tbody>
          {filas.map(ev => (
            <tr key={ev.id} data-id={ev.id} className={errores[ev.id] ? 'table-danger' : ''}>
              <td>{modoEdicion ? (
                <input type="date" className="form-control form-control-sm" style={{ minWidth: 125 }}
                  value={ev.fecha || ''} {...propsEdicion(ev, 'fecha')} />
              ) : formatDate(ev.fecha)}</td>
              <td className="font-monospace">{modoEdicion ? (
                <input type="time" className="form-control form-control-sm" style={{ minWidth: 90 }}
                  value={fmtHora(ev.hora)} {...propsEdicion(ev, 'hora')} />
              ) : fmtHora(ev.hora)}</td>
              <td>{modoEdicion ? (
                <select className="form-select form-select-sm" style={{ minWidth: 130 }}
                  value={ev.tipo_evento || ''} {...propsEdicion(ev, 'tipo_evento')}>
                  <option value="">Seleccione...</option>
                  {tipos.map(t => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                </select>
              ) : <span className="badge" style={{ background: colorDe(ev), color: '#fff' }}>{ev.tipo_evento_nombre}</span>}</td>
              <td>{modoEdicion ? (
                <select className="form-select form-select-sm" style={{ minWidth: 140 }}
                  value={ev.area || ''} {...propsEdicion(ev, 'area')}>
                  <option value="">Seleccione...</option>
                  {areas.map(a => <option key={a.codigo_area} value={a.codigo_area}>{a.nombre_area}</option>)}
                </select>
              ) : (ev.area_nombre || ev.area)}</td>
              <td>{modoEdicion ? (
                <select className="form-select form-select-sm" style={{ minWidth: 150 }}
                  value={ev.congregacion || ''} {...propsEdicion(ev, 'congregacion')}>
                  <option value="">Seleccione...</option>
                  {congregaciones.map(c => <option key={c.codigo} value={c.codigo}>{c.nombre}</option>)}
                </select>
              ) : (ev.congregacion_nombre || ev.congregacion)}</td>
              <td className="fw-semibold">{modoEdicion ? (
                <input className="form-control form-control-sm" maxLength={50} style={{ minWidth: 170 }}
                  value={ev.descripcion || ''} {...propsEdicion(ev, 'descripcion')} />
              ) : ev.descripcion}</td>
              <td className="small text-muted">{modoEdicion ? (
                <input className="form-control form-control-sm" style={{ minWidth: 180 }}
                  value={ev.comentarios || ''} {...propsEdicion(ev, 'comentarios')} />
              ) : (ev.comentarios || '—')}</td>
              <td className="text-center text-nowrap">
                {guardando.has(ev.id) && <span className="spinner-border spinner-border-sm text-success me-2"></span>}
                {!guardando.has(ev.id) && errores[ev.id] && (
                  <i className="bi bi-exclamation-circle text-danger me-2" title={errores[ev.id]}></i>
                )}
                <button type="button" className="btn btn-sm p-0 px-1 me-1"
                  title={ev.SwBloqueado ? 'Desbloquear evento' : 'Bloquear evento'}
                  disabled={!puedeBloquear || guardando.has(ev.id)}
                  onClick={() => onBloquear(ev)}>
                  <i className={`bi ${ev.SwBloqueado ? 'bi-lock-fill text-warning' : 'bi-unlock text-muted'}`}></i>
                </button>
                <div className="btn-group btn-group-sm">
                  <button className="btn btn-outline-primary" disabled={!canEdit || !!ev.SwBloqueado}
                    onClick={() => onEditar(ev)}
                    title={ev.SwBloqueado ? 'El evento está bloqueado' : 'Editar'}>
                    <i className="bi bi-pencil"></i>
                  </button>
                  <button className="btn btn-outline-danger" disabled={!canDel || !!ev.SwBloqueado}
                    onClick={() => eliminar(ev)}
                    title={ev.SwBloqueado ? 'El evento está bloqueado' : 'Eliminar'}>
                    <i className="bi bi-trash"></i>
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function VistaAnio({ fecha, porDia, onVerMes, abrirNuevo, canAdd,
  onClicDia, colorDe, mesesPorFila = 4, eventosDiaTooltip,
  mostrarTexto = false, tamanoTexto = 9 }) {
  const y = fecha.getFullYear();
  const columnas = Math.max(1, Math.min(4, mesesPorFila));
  const filas = Math.ceil(12 / columnas);
  return (
    <div className="h-100 p-2" style={{
      display: 'grid',
      gridTemplateColumns: `repeat(${columnas}, minmax(0, 1fr))`,
      gridTemplateRows: `repeat(${filas}, minmax(0, 1fr))`,
      gap: 10,
    }}>
      {Array.from({ length: 12 }, (_, m) => {
        const diasEnMes = new Date(y, m + 1, 0).getDate();
        const offset = (new Date(y, m, 1).getDay() + 6) % 7;
        return (
          <div key={m} className="card h-100 border shadow-sm d-flex flex-column" style={{ minHeight: 0 }}>
            <div className="d-flex align-items-center justify-content-between pe-2">
              <button className="btn btn-link text-decoration-none fw-semibold text-dark"
                onClick={() => onVerMes(m)}>
                {MESES[m]}
                <i className="bi bi-search ms-1 small text-muted"></i>
              </button>
              {canAdd && (
                <button type="button" className="btn btn-sm p-0 text-muted" title={`Agregar evento en ${MESES[m]}`}
                  onClick={() => abrirNuevo(iso(new Date(y, m, 1)))}>
                  <i className="bi bi-plus-lg"></i>
                </button>
              )}
            </div>
            <div className="px-2 pb-2 flex-fill d-flex flex-column justify-content-between" style={{ minHeight: 0 }}>
              <div className="d-flex">
                {DIAS.map(d => <div key={d} className="flex-fill text-center text-muted"
                  style={{ fontSize: 9 }}>{d[0]}</div>)}
              </div>
              <div className="d-flex flex-wrap flex-fill" style={{ alignContent: 'stretch' }}>
                {Array.from({ length: offset }, (_, i) => <div key={`o${i}`} style={{ width: '14.28%' }} />)}
                {Array.from({ length: diasEnMes }, (_, i) => {
                  const d = new Date(y, m, i + 1);
                  const key = iso(d);
                  const evs = porDia[key] || [];
                  const esHoy = mismoDia(d, new Date());
                  const lineas = mostrarTexto
                    ? Math.min(evs.length, 3) + (evs.length > 3 ? 1 : 0) : 0;
                  const minAlto = mostrarTexto
                    ? 18 + lineas * Math.ceil(tamanoTexto * 1.2) : 20;
                  return (
                    <div key={key} className="text-center"
                      {...(eventosDiaTooltip ? eventosDiaTooltip(key) : {})}
                      style={{ width: '14.28%', cursor: 'pointer', display: 'flex',
                        flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                        overflow: 'hidden', minHeight: minAlto }}
                      onClick={() => onClicDia(d, evs.length === 1 ? evs[0] : null)}>
                      <span className={`small rounded-circle ${esHoy ? 'bg-success text-white' : ''}`}
                        style={{ display: 'inline-block', width: 18, height: 18, lineHeight: '18px', fontSize: 10 }}>
                        {d.getDate()}
                      </span>
                      {mostrarTexto ? (
                        <div className="w-100 d-flex flex-column" style={{ marginTop: 1, minWidth: 0 }}>
                          {evs.slice(0, 3).map(ev => (
                            <div key={ev.id} className="text-truncate"
                              title={`${fmtHora(ev.hora)} · ${ev.descripcion}${ev.SwBloqueado ? ' (Bloqueado)' : ''}`}
                              onClick={e => { e.stopPropagation(); onClicDia(d, ev); }}
                              style={{ fontSize: tamanoTexto, lineHeight: 1.15, color: colorDe(ev),
                                       fontWeight: ev.SwBloqueado ? 700 : 400, cursor: 'pointer' }}>
                              {ev.SwBloqueado && <i className="bi bi-lock-fill me-1"
                                style={{ fontSize: Math.max(6, tamanoTexto - 1) }}></i>}
                              {ev.descripcion}
                            </div>
                          ))}
                          {evs.length > 3 && (
                            <div className="text-muted" style={{ fontSize: Math.max(6, tamanoTexto - 1) }}>
                              +{evs.length - 3} más
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="d-flex justify-content-center gap-1" style={{ height: 6 }}>
                          {evs.slice(0, 3).map(ev => (
                            <span key={ev.id} style={{ width: 5, height: 5, borderRadius: '50%',
                              background: colorDe(ev),
                              boxShadow: ev.SwBloqueado ? '0 0 0 1px #212529' : 'none' }} />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function VistaMes({ fecha, porDia, celdaDia, onVerSemana }) {
  const celdas = celdasMes(fecha.getFullYear(), fecha.getMonth());
  const semanas = [];
  for (let i = 0; i < celdas.length; i += 7) semanas.push(celdas.slice(i, i + 7));
  return (
    <div className="p-2">
      <div className="d-flex">
        <div style={{ width: 34 }}></div>
        {DIAS.map(d => (
          <div key={d} className="flex-fill text-center text-muted small fw-semibold py-1">{d}</div>
        ))}
      </div>
      {semanas.map((sem, idx) => (
        <div key={idx} className="d-flex">
          <div style={{ width: 34 }}
            className="d-flex align-items-center justify-content-center border rounded m-1 bg-light"
            title="Ver semana">
            <button className="btn btn-sm btn-outline-secondary px-1 py-0"
              onClick={() => onVerSemana(sem[0])}>
              <i className="bi bi-arrow-right"></i>
            </button>
          </div>
          {sem.map(d => celdaDia(d, porDia[iso(d)]))}
        </div>
      ))}
    </div>
  );
}

function VistaSemana({ fecha, porDia, chip, abrirNuevo, canAdd, onVerDia, onDrop, canMover, destinoArrastre }) {
  const inicio = inicioSemana(fecha);
  const dias = Array.from({ length: 7 }, (_, i) => addDays(inicio, i));
  return (
    <div className="d-flex p-2" style={{ overflowX: 'auto' }}>
      {dias.map(d => {
        const evs = porDia[iso(d)] || [];
        const esHoy = mismoDia(d, new Date());
        return (
          <div key={iso(d)} data-fecha={iso(d)}
            className={`flex-fill border rounded m-1 ${destinoArrastre === iso(d) ? 'border-success border-3' : ''}`}
            style={{ minWidth: 120, minHeight: 300 }}
            onDragOver={(e) => canMover && e.preventDefault()}
            onDrop={(e) => canMover && onDrop(e, iso(d))}>
            <div className="text-center border-bottom py-1" style={{ background: esHoy ? '#198754' : '#f8f9fa' }}>
              <button className="btn btn-link btn-sm text-decoration-none p-0"
                style={{ color: esHoy ? '#fff' : 'inherit' }}
                onClick={() => onVerDia(d)}>
                <div className="small fw-semibold">{DIAS[(d.getDay() + 6) % 7]}</div>
                <div className={esHoy ? 'fw-bold text-white' : 'fw-bold'}>{d.getDate()}</div>
              </button>
            </div>
            <div className="p-1">
              {evs.map(ev => chip(ev))}
              {canAdd && (
                <button className="btn btn-sm btn-link text-muted w-100"
                  style={{ fontSize: 11 }} onClick={() => abrirNuevo(iso(d))}>
                  <i className="bi bi-plus"></i>
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function VistaDia({ fecha, eventos, abrirNuevo, onEditar, canAdd, onDrop, canMover, colorDe }) {
  const esHoy = mismoDia(fecha, new Date());
  return (
    <div className="p-3" data-fecha={iso(fecha)}
      onDragOver={(e) => canMover && e.preventDefault()}
      onDrop={(e) => canMover && onDrop(e, iso(fecha))}>
      <div className="d-flex align-items-center justify-content-between mb-2">
        <h5 className="mb-0">
          {formatDate(iso(fecha))}
          {esHoy && <span className="badge bg-success ms-2">Hoy</span>}
        </h5>
        {canAdd && (
          <button className="btn btn-sm btn-outline-success" onClick={() => abrirNuevo(iso(fecha))}>
            <i className="bi bi-plus-lg me-1"></i>Agregar
          </button>
        )}
      </div>
      {!eventos.length ? (
        <EmptyState icon="bi-calendar2-x" title="Día libre"
          subtitle="No hay eventos para este día" />
      ) : (
        <div className="table-responsive">
          <table className="table table-hover table-sm align-middle mb-0">
            <thead className="table-dark">
              <tr>
                <th>Hora</th>
                <th>Tipo</th>
                <th>Descripción</th>
                <th>Área</th>
                <th>Congregación</th>
                <th>Comentarios</th>
              </tr>
            </thead>
            <tbody>
              {eventos.map(ev => (
                <tr key={ev.id} onClick={() => onEditar(ev)} style={{ cursor: 'pointer' }}>
                  <td className="font-monospace">{fmtHora(ev.hora)}</td>
                  <td>
                    <span className="badge" style={{ background: colorDe(ev), color: '#fff' }}>
                      {ev.tipo_evento_icono && <i className={`bi ${ev.tipo_evento_icono} me-1`}></i>}
                      {ev.tipo_evento_nombre}
                    </span>
                  </td>
                  <td className="fw-semibold">
                    {ev.SwBloqueado && <i className="bi bi-lock-fill text-warning me-1" title="Bloqueado"></i>}
                    {ev.descripcion}
                  </td>
                  <td>{ev.area_nombre || ev.area}</td>
                  <td>{ev.congregacion_nombre || ev.congregacion}</td>
                  <td className="small text-muted">{ev.comentarios || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── Modal para duplicar un evento en una o varias fechas ───────────────────
function ModalDuplicar({ dup, onToggle, onConfirm, onCerrar, onPrevMes, onNextMes }) {
  if (!dup.open) return null;
  const mes = dup.mes;
  const celdas = celdasMesFijo(mes.getFullYear(), mes.getMonth());
  return (
    <div className="modal d-block" style={{ background: 'rgba(0,0,0,0.7)', zIndex: 1070 }}
      onClick={e => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div className="modal-dialog modal-dialog-centered">
        <div className="modal-content">
          <div className="modal-header bg-primary text-white">
            <h5 className="modal-title">
              <i className="bi bi-copy me-2"></i>Duplicar evento
            </h5>
            <button className="btn-close btn-close-white" onClick={onCerrar}></button>
          </div>
          <div className="modal-body">
            <p className="small text-muted mb-2">
              Selecciona una o varias fechas donde se repetirá la misma actividad
              (copias independientes entre sí).
            </p>
            <div className="d-flex justify-content-between align-items-center mb-2">
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onPrevMes}>
                <i className="bi bi-chevron-left"></i>
              </button>
              <span className="fw-semibold">{MESES[mes.getMonth()]} {mes.getFullYear()}</span>
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onNextMes}>
                <i className="bi bi-chevron-right"></i>
              </button>
            </div>
            <div className="d-flex">
              {DIAS.map(d => <div key={d} className="flex-fill text-center text-muted" style={{ fontSize: 11 }}>{d[0]}</div>)}
            </div>
            <div className="d-flex flex-wrap border-top border-start">
              {celdas.map(d => {
                const key = iso(d);
                const sel = dup.sel.includes(key);
                const fuera = d.getMonth() !== mes.getMonth();
                return (
                  <button key={key} type="button"
                    className={`btn btn-sm p-0 border-0 border-end border-bottom rounded-0
                      ${sel ? 'btn-success text-white' : fuera ? 'bg-light text-muted' : 'btn-outline-light text-dark'}`}
                    style={{ width: '14.28%', height: 34, fontSize: 12 }}
                    onClick={() => onToggle(d)}>
                    {d.getDate()}
                  </button>
                );
              })}
            </div>
            <div className="mt-2">
              {dup.sel.length ? (
                <>
                  <span className="small fw-semibold">{dup.sel.length} fecha(s) seleccionada(s):</span>
                  <div className="d-flex flex-wrap gap-1 mt-1">
                    {[...dup.sel].sort().map(f => (
                      <button key={f} type="button" className="badge bg-success border-0"
                        title="Quitar" onClick={() => onToggle(parse(f))}>
                        {f} <i className="bi bi-x ms-1"></i>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <span className="small text-muted">Ninguna fecha seleccionada.</span>
              )}
            </div>
          </div>
          <div className="modal-footer">
            <button className="btn btn-outline-secondary" onClick={onCerrar}>Cancelar</button>
            <button className="btn btn-success" disabled={!dup.sel.length} onClick={onConfirm}>
              <i className="bi bi-copy me-1"></i>Crear {dup.sel.length || ''} copia(s)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
