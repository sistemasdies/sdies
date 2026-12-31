import { useEffect, useState, useCallback, useRef } from 'react';
import MainLayout from '../../components/layout/MainLayout';
import TopBar from '../../components/layout/TopBar';
import PageHeader from '../../components/common/PageHeader';
import Spinner from '../../components/common/Spinner';
import AvisoCierre from '../../components/common/AvisoCierre';
import MultiSelect from '../../components/common/MultiSelect';
import { getAsientos, getMovimiento, eliminarMovimiento, anularMovimiento, editarLineaMovimiento, editarLineasMovimientos, agregarLineaMovimiento } from '../../api/asientos';
import { getComprobantes } from '../../api/comprobantes';
import { getCuentas }     from '../../api/cuentas';
import { getCentrosCosto } from '../../api/centrosCosto';
import { getTerceros }    from '../../api/terceros';
import { formatMoney, formatDate } from '../../utils/formato';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { usePerm } from '../../hooks/usePerm';
import { useAuth } from '../../context/AuthContext';
import { useBuscador } from '../../hooks/useBuscador';
import ModalBuscador from '../../components/common/ModalBuscador';
import { usePreferencias } from '../../hooks/usePreferencias';
import toast from 'react-hot-toast';

const FILTROS_INICIALES = {
  fecha_desde:'', fecha_hasta:'', comprobante:[], cuenta:[], centro_costo:[],
  tercero:[], vr_debitos_min:'', vr_debitos_max:'', vr_creditos_min:'', vr_creditos_max:'',
  num_comprob_min:'', num_comprob_max:'', doc_ref:'', doc_soporte:'', observacion:'',
};

// Si "fecha desde" es el día 1 de un mes, "fecha hasta" pasa al último día de ese mes.
const ultimoDiaDelMes = (isoFecha) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoFecha || '');
  if (!m || Number(m[3]) !== 1) return null;
  const y = Number(m[1]), mes = Number(m[2]);
  const ultimo = new Date(y, mes, 0).getDate();
  return `${m[1]}-${m[2]}-${String(ultimo).padStart(2, '0')}`;
};

// Anchos de la tabla de asientos (px). Las columnas fijas no cambian y el
// sobrante se reparte entre Cuenta 1, Cuenta 2, Observación, Débitos y Créditos.
const ANCHOS_FIJOS = 472; // 70 + 64 + 60 + 70 + 100 + 108
const ANCHO_MIN_TABLA = 892;
const PESOS_FLEX = [0.24, 0.24, 0.22, 0.15, 0.15];
const MIN_FLEX = [95, 95, 90, 70, 70];

function calcularAnchosTabla(anchoDisponible) {
  const ancho = Math.max(Math.round(anchoDisponible) || ANCHO_MIN_TABLA, ANCHO_MIN_TABLA);
  const restante = ancho - ANCHOS_FIJOS;
  const flex = PESOS_FLEX.map((peso, i) =>
    Math.max(MIN_FLEX[i], Math.round(restante * peso)));

  // Si los mínimos empujan el total por encima del espacio, se quita el exceso
  // a las columnas que todavía tienen margen sobre su mínimo.
  let exceso = flex.reduce((sum, w) => sum + w, 0) - restante;
  while (exceso > 0) {
    const reducibles = flex
      .map((w, i) => ({ i, espacio: w - MIN_FLEX[i] }))
      .filter((x) => x.espacio > 0);
    if (!reducibles.length) break;
    const totalReducible = reducibles.reduce((sum, x) => sum + x.espacio, 0);
    reducibles.forEach(({ i, espacio }) => {
      const quitar = Math.min(
        espacio,
        Math.max(1, Math.round(exceso * espacio / totalReducible)),
      );
      flex[i] -= quitar;
      exceso -= quitar;
    });
  }

  // Ajuste de redondeo: el total debe coincidir exactamente con el ancho dado.
  const falta = restante - flex.reduce((sum, w) => sum + w, 0);
  if (falta > 0) flex[0] += falta;

  const px = [70, 64, 60, flex[0], flex[1], flex[2], 70, flex[3], flex[4], 100, 108];
  return { px, total: px.reduce((sum, w) => sum + w, 0) };
}

export default function AsientosPage() {
  const { hasControl } = useAuth();
  const buscador       = useBuscador();
  const { data: prefs, guardar: guardarPrefs, estaListo: prefsListo } = usePreferencias();
  const [searchParams] = useSearchParams();
  const initialComp = searchParams.get('cod_comprob');
  const initialPlantilla = searchParams.get('plantilla');
  const [asientos,  setAsientos]  = useState([]);
  const [loading,   setLoading]   = useState(true);
  const [total,     setTotal]     = useState(0);
  const [pagina,    setPagina]    = useState(1);
  const [pageSize,  setPageSize]  = useState(25);
  const [filtros,   setFiltros]   = useState(() => ({
    ...FILTROS_INICIALES,
    comprobante: initialComp ? [initialComp] : [],
  }));
  const [opciones,  setOpciones]  = useState({ comprobantes:[], cuentas:[], centros:[], terceros:[] });
  const [orden,     setOrden]     = useState(() => initialComp
    ? { campo:'num_comprob', dir:'desc' }
    : { campo:'fecha', dir:'desc' });
  const [detalle,   setDetalle]   = useState({ show:false, lineas:[], loading:false, titulo:'', fecha:'' });
  const [editando,   setEditando]   = useState(false);
  const [edits,      setEdits]      = useState({});
  const [editSaving, setEditSaving] = useState(null);
  const [anular,    setAnular]    = useState({ show:false, cod_comprob:'', num_comprob:'', ok:'', loading:false });
  const [eliminar,  setEliminar]  = useState({ show:false, cod_comprob:'', num_comprob:'', ok:'', loading:false });
  const [filaActiva, setFilaActiva] = useState(-1);
  const [anchosTabla, setAnchosTabla] = useState(() => calcularAnchosTabla(1000));
  const tbodyRef = useRef(null);
  const tablaWrapRef = useRef(null);
  const { canAdd, canDel, canAnular } = usePerm(window.location.pathname);
  const navigate = useNavigate();

  useEffect(() => { setFilaActiva(-1); }, [asientos]);

  // Recalcular los anchos de las columnas flexibles cuando cambia el contenedor.
  useEffect(() => {
    const el = tablaWrapRef.current;
    if (!el || loading) return undefined;
    const actualizar = () => setAnchosTabla(calcularAnchosTabla(el.clientWidth));
    actualizar();
    const observer = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(actualizar)
      : null;
    if (observer) observer.observe(el);
    window.addEventListener('resize', actualizar);
    return () => {
      if (observer) observer.disconnect();
      window.removeEventListener('resize', actualizar);
    };
  }, [loading]);

  useEffect(() => {
    getComprobantes().then(r => setOpciones(o => ({ ...o, comprobantes:r.data.results || r.data }))).catch(()=>{});
    getCuentas({ page_size: 10000 }).then(r => setOpciones(o => ({ ...o, cuentas:r.data.results || r.data }))).catch(()=>{});
    getCentrosCosto().then(r => setOpciones(o => ({ ...o, centros:r.data.results || r.data }))).catch(()=>{});
    getTerceros({ page_size: 10000 }).then(r => setOpciones(o => ({ ...o, terceros:r.data.results || r.data }))).catch(()=>{});
  }, []);

  // Rehidratar filtros, orden y tamaño de página en un solo paso, antes de
  // lanzar la primera consulta (evita cargar dos veces al entrar al módulo).
  const [hidratado, setHidratado] = useState(false);
  useEffect(() => {
    if (!prefsListo || hidratado) return;
    const guardados = initialComp ? null : prefs?.['asientos'];
    if (guardados?.filtros) {
      setFiltros(f => ({ ...f, ...guardados.filtros, comprobante: guardados.filtros.comprobante || f.comprobante }));
      if (guardados.orden) setOrden(guardados.orden);
    }
    if (guardados?.pageSize) setPageSize(guardados.pageSize);
    setHidratado(true);
  }, [prefsListo, hidratado, prefs, initialComp]);

  // Persistir filtros, orden y tamaño de página en preferencias (debounce sencillo)
  useEffect(() => {
    if (!hidratado || !guardarPrefs) return;
    const prefsAtrasadas = setTimeout(() => {
      guardarPrefs({ 'asientos': { ...(prefs?.['asientos'] || {}), filtros, orden, pageSize } });
    }, 600);
    return () => clearTimeout(prefsAtrasadas);
  }, [hidratado, filtros, orden, pageSize]);

  const cargar = useCallback(() => {
    setLoading(true);
    const params = {
      page: pagina, page_size: pageSize,
      fecha_desde: filtros.fecha_desde || undefined,
      fecha_hasta: filtros.fecha_hasta || undefined,
      comprobante: filtros.comprobante.length ? filtros.comprobante.join(',') : undefined,
      cuenta:      filtros.cuenta.length      ? filtros.cuenta.join(',')      : undefined,
      centro_costo:filtros.centro_costo.length? filtros.centro_costo.join(',') : undefined,
      cedula:      filtros.tercero.length     ? filtros.tercero.join(',')     : undefined,
      vr_debitos_min:  filtros.vr_debitos_min  || undefined,
      vr_debitos_max:  filtros.vr_debitos_max  || undefined,
      vr_creditos_min: filtros.vr_creditos_min || undefined,
      vr_creditos_max: filtros.vr_creditos_max || undefined,
      num_comprob_min: filtros.num_comprob_min || undefined,
      num_comprob_max: filtros.num_comprob_max || undefined,
      doc_ref:      filtros.doc_ref      || undefined,
      doc_soporte:  filtros.doc_soporte  || undefined,
      observacion:  filtros.observacion  || undefined,
      ...(orden.campo !== 'diferencia' ? { orden: (orden.dir === 'desc' ? '-' : '') + orden.campo } : {}),
    };
    Object.keys(params).forEach(k => params[k] === undefined && delete params[k]);
    getAsientos(params).then(r => {
      let rows = r.data.results || r.data;
      if (orden.campo === 'diferencia') {
        rows = [...rows].sort((a, b) => {
          const da = Math.abs((parseFloat(a.total_debitos) || 0) - (parseFloat(a.total_creditos) || 0));
          const db = Math.abs((parseFloat(b.total_debitos) || 0) - (parseFloat(b.total_creditos) || 0));
          return orden.dir === 'asc' ? da - db : db - da;
        });
      }
      setAsientos(rows);
      setTotal(r.data.count || 0);
    }).catch(()=>{}).finally(() => setLoading(false));
  }, [pagina, filtros, orden, pageSize]);

  useEffect(() => {
    if (!hidratado) return;
    cargar();
  }, [hidratado, cargar]);

  const abrirEliminar = (a) => setEliminar({ show:true, cod_comprob:a.cod_comprob, num_comprob:a.num_comprob, ok:'', loading:false });

  const handleConfirmaEliminar = async () => {
    if (eliminar.ok.trim().toUpperCase() !== 'OK') {
      toast.error('Debe escribir "Ok" para confirmar');
      return;
    }
    setEliminar(e => ({ ...e, loading: true }));
    try {
      await eliminarMovimiento(eliminar.cod_comprob, eliminar.num_comprob);
      toast.success('Movimiento eliminado');
      setEliminar({ show:false, cod_comprob:'', num_comprob:'', ok:'', loading:false });
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Error al eliminar');
      setEliminar(e => ({ ...e, loading: false }));
    }
  };

  const handleAnular = async () => {
    if (anular.ok.trim().toUpperCase() !== 'OK') {
      toast.error('Debe escribir "Ok" para confirmar');
      return;
    }
    setAnular(a => ({ ...a, loading: true }));
    try {
      await anularMovimiento(anular.cod_comprob, anular.num_comprob);
      toast.success('Movimiento anulado');
      setAnular({ show:false, cod_comprob:'', num_comprob:'', ok:'', loading:false });
      cargar();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Error al anular');
      setAnular(a => ({ ...a, loading: false }));
    }
  };

  const handleVer = async (a) => {
    setDetalle({ show:true, lineas:[], loading:true, titulo:a.referencia, fecha:a.fecha });
    try {
      const r = await getMovimiento({ cod_comprob: a.cod_comprob, num_comprob: a.num_comprob });
      setDetalle(d => ({ ...d, lineas:r.data, loading:false, fecha:r.data[0]?.fecha || d.fecha }));
      setEditando(false);
      setEdits({});
    } catch (err) {
      toast.error('Error al cargar el detalle');
      setDetalle(d => ({ ...d, loading:false }));
    }
  };

  const nuevoEdits = (lineas) => {
    const m = {};
    lineas.forEach(l => {
      m[l.id] = {
        fecha:         l.fecha,
        cuenta:        l.cuenta || '',
        doc_ref:       l.doc_ref || '',
        observacion:   l.observacion || '',
        cedula:        l.cedula || '',
        centro_costo:  l.centro_costo || '',
        doc_soporte:   l.doc_soporte || '',
        vr_debitos:    l.vr_debitos ?? '',
        vr_creditos:   l.vr_creditos ?? '',
      };
    });
    return m;
  };

  const abrirEdicion = () => { setEdits(nuevoEdits(detalle.lineas)); setEditando(true); };

  const esNueva = (l) => String(l.id).startsWith('nuevo-');

  const adicionarRegistro = () => {
    const lineas = detalle.lineas;
    const l0 = lineas[0];
    const maxItem = lineas.reduce((m, l) => Math.max(m, l.item_comprob || 0), 0);
    const nuevoId = `nuevo-${Date.now()}`;
    const fechaBase = edits[l0?.id]?.fecha || detalle.fecha || '';
    const nuevaLinea = {
      id: nuevoId,
      cod_comprob: l0?.cod_comprob || '',
      num_comprob: l0?.num_comprob || 0,
      item_comprob: maxItem + 1,
      fecha: fechaBase,
      cuenta: '',
      cuenta_descripcion: '',
      doc_ref: '',
      observacion: '',
      cedula: '',
      tercero_nombre: '',
      centro_costo: '',
      cc_descripcion: '',
      doc_soporte: '',
      vr_debitos: '',
      vr_creditos: '',
    };
    setDetalle(d => ({ ...d, lineas: [...d.lineas, nuevaLinea] }));
    setEdits(m => ({
      ...m,
      [nuevoId]: {
        fecha: fechaBase,
        cuenta: '',
        doc_ref: '',
        observacion: '',
        cedula: '',
        centro_costo: '',
        doc_soporte: '',
        vr_debitos: '',
        vr_creditos: '',
      },
    }));
  };

  const duplicarLinea = (l) => {
    const e = edits[l.id];
    if (!e) return;
    if (l.editable === false) {
      toast.error('No puede duplicar un renglón restringido para su rol.');
      return;
    }
    const lineas = [...detalle.lineas];
    const idx = lineas.findIndex(li => li.id === l.id);
    if (idx < 0) return;
    const nuevoId = `nuevo-${Date.now()}`;
    const nuevaLinea = {
      id: nuevoId,
      cod_comprob: l.cod_comprob,
      num_comprob: l.num_comprob,
      item_comprob: l.item_comprob + 1,
      fecha: e.fecha,
      cuenta: e.cuenta,
      cuenta_descripcion: descCuenta(e.cuenta),
      doc_ref: e.doc_ref,
      observacion: e.observacion,
      cedula: e.cedula,
      tercero_nombre: nombreTerc(e.cedula),
      centro_costo: e.centro_costo,
      cc_descripcion: descCentro(e.centro_costo),
      doc_soporte: e.doc_soporte,
      vr_debitos: e.vr_debitos,
      vr_creditos: e.vr_creditos,
    };
    lineas.splice(idx + 1, 0, nuevaLinea);
    const lineasReordenadas = lineas.map((li, i) => ({ ...li, item_comprob: i + 1 }));
    setDetalle(d => ({ ...d, lineas: lineasReordenadas }));
    setEdits(m => ({
      ...m,
      [nuevoId]: {
        fecha: e.fecha,
        cuenta: e.cuenta,
        doc_ref: e.doc_ref,
        observacion: e.observacion,
        cedula: e.cedula,
        centro_costo: e.centro_costo,
        doc_soporte: e.doc_soporte,
        vr_debitos: e.vr_debitos,
        vr_creditos: e.vr_creditos,
      },
    }));
  };

  const setEdit = (id, campo, valor) =>
    setEdits(m => ({ ...m, [id]: { ...m[id], [campo]: valor } }));

  const setFechaMov = (valor) => setEdits(m => {
    const n = {};
    Object.keys(m).forEach(k => n[k] = { ...m[k], fecha: valor });
    return n;
  });

  const moverRenglon = (id, delta) => {
    const idx = detalle.lineas.findIndex(l => l.id === id);
    const destino = idx + delta;
    if (idx < 0 || destino < 0 || destino >= detalle.lineas.length) return;
    if (detalle.lineas[idx].editable === false ||
        detalle.lineas[destino].editable === false) {
      toast.error('No puede reordenar renglones restringidos para su rol.');
      return;
    }
    const idA = detalle.lineas[idx].id;
    const idB = detalle.lineas[destino].id;
    setEdits(m => {
      const a = m[idA];
      const b = m[idB];
      if (!a || !b) return m;
      const n = { ...m };
      n[idA] = b;
      n[idB] = a;
      return n;
    });
  };

  const descCuenta = (cod) => opciones.cuentas.find(c => c.codigo === cod)?.descripcion || '';
  const nombreTerc = (ced) => opciones.terceros.find(t => t.cedula === ced)?.nombre_completo || '';
  const descCentro = (cod) => opciones.centros.find(c => c.codigo === cod)?.descripcion || '';

  const totalDeb = editando
    ? Object.values(edits).reduce((s, e) => s + (parseFloat(e.vr_debitos)  || 0), 0)
    : detalle.lineas.reduce((s, l) => s + (parseFloat(l.vr_debitos)  || 0), 0);
  const totalCre = editando
    ? Object.values(edits).reduce((s, e) => s + (parseFloat(e.vr_creditos) || 0), 0)
    : detalle.lineas.reduce((s, l) => s + (parseFloat(l.vr_creditos) || 0), 0);
  const diferencia = totalDeb - totalCre;

  const f3Cuenta = (e, id) => buscador.onKeyDown(e, 'cuenta', id, (item, ctx) => {
    setEdit(ctx, 'cuenta', item.codigo);
  });
  const f3Tercero = (e, id) => buscador.onKeyDown(e, 'tercero', id, (item, ctx) => {
    setEdit(ctx, 'cedula', item.cedula);
  });
  const f3CC = (e, id) => buscador.onKeyDown(e, 'cc', id, (item, ctx) => {
    setEdit(ctx, 'centro_costo', item.codigo);
  });

  const datosBuscador = () => {
    const t = buscador.estado.tipo;
    if (t === 'cuenta')  return opciones.cuentas;
    if (t === 'tercero') return opciones.terceros;
    if (t === 'cc')      return opciones.centros;
    return [];
  };

  const guardarLinea = async (l) => {
    const e = edits[l.id];
    if (!e) return;
    if (l.editable === false) {
      toast.error('Este renglón no es editable con su rol (dato restringido).');
      return;
    }
    setEditSaving(l.id);
    try {
      if (esNueva(l)) {
        await agregarLineaMovimiento({
          cod_comprob:  l.cod_comprob,
          num_comprob:  l.num_comprob,
          cuenta:       e.cuenta,
          doc_ref:      e.doc_ref,
          observacion:  e.observacion,
          cedula:       e.cedula || null,
          centro_costo: e.centro_costo || null,
          doc_soporte:  e.doc_soporte,
          vr_debitos:   e.vr_debitos === '' ? 0 : e.vr_debitos,
          vr_creditos:  e.vr_creditos === '' ? 0 : e.vr_creditos,
        });
        toast.success('Línea creada');
      } else {
        await editarLineaMovimiento({
          cod_comprob:  l.cod_comprob,
          num_comprob:  l.num_comprob,
          item_comprob: l.item_comprob,
          fecha:        e.fecha,
          cuenta:       e.cuenta,
          doc_ref:      e.doc_ref,
          observacion:  e.observacion,
          cedula:       e.cedula || null,
          centro_costo: e.centro_costo || null,
          doc_soporte:  e.doc_soporte,
          vr_debitos:   e.vr_debitos === '' ? 0 : e.vr_debitos,
          vr_creditos:  e.vr_creditos === '' ? 0 : e.vr_creditos,
        });
        toast.success('Línea actualizada');
      }
      const r = await getMovimiento({ cod_comprob: l.cod_comprob, num_comprob: l.num_comprob });
      setDetalle(d => ({ ...d, lineas: r.data, fecha: r.data[0]?.fecha || d.fecha }));
      setEdits(nuevoEdits(r.data));
      cargar();
    } catch (err) {
      const msg = err.response?.data?.detail;
      toast.error(Array.isArray(msg) ? msg.join(' · ') : (msg || 'Error al guardar la línea'));
    } finally { setEditSaving(null); }
  };

  const guardarFecha = async () => {
    const l0 = detalle.lineas[0];
    const e = l0 && edits[l0.id];
    if (!l0 || !e) return;
    setEditSaving('fecha');
    try {
      await editarLineaMovimiento({
        cod_comprob:  l0.cod_comprob,
        num_comprob:  l0.num_comprob,
        item_comprob: l0.item_comprob,
        fecha:        e.fecha,
      });
      toast.success('Fecha actualizada');
      const r = await getMovimiento({ cod_comprob: l0.cod_comprob, num_comprob: l0.num_comprob });
      setDetalle(d => ({ ...d, lineas: r.data, fecha: r.data[0]?.fecha || d.fecha }));
      setEdits(nuevoEdits(r.data));
      cargar();
    } catch (err) {
      const msg = err.response?.data?.detail;
      toast.error(Array.isArray(msg) ? msg.join(' · ') : (msg || 'Error al actualizar la fecha'));
    } finally { setEditSaving(null); }
  };

  const guardarTodos = async () => {
    const lineas = detalle.lineas;
    if (!lineas || lineas.length === 0) return;
    const l0 = lineas[0];
    const existentes = lineas.filter(l => !esNueva(l) && l.editable !== false);
    const nuevas = lineas.filter(l => esNueva(l));
    setEditSaving('todos');
    try {
      if (existentes.length > 0) {
        const lineasPayload = existentes
          .map(l => {
            const e = edits[l.id];
            if (!e) return null;
            return {
              cod_comprob:  l.cod_comprob,
              num_comprob:  l.num_comprob,
              item_comprob: l.item_comprob,
              cuenta:       e.cuenta,
              doc_ref:      e.doc_ref,
              observacion:  e.observacion,
              cedula:       e.cedula || null,
              centro_costo: e.centro_costo || null,
              doc_soporte:  e.doc_soporte,
              vr_debitos:   e.vr_debitos === '' ? 0 : e.vr_debitos,
              vr_creditos:  e.vr_creditos === '' ? 0 : e.vr_creditos,
            };
          })
          .filter(Boolean);
        const l0e = l0 && edits[l0.id];
        const payload = { lineas: lineasPayload };
        if (l0e && l0e.fecha) payload.fecha = l0e.fecha;
        await editarLineasMovimientos(payload);
      }
      for (const l of nuevas) {
        const e = edits[l.id];
        if (!e) continue;
        await agregarLineaMovimiento({
          cod_comprob:  l.cod_comprob,
          num_comprob:  l.num_comprob,
          cuenta:       e.cuenta,
          doc_ref:      e.doc_ref,
          observacion:  e.observacion,
          cedula:       e.cedula || null,
          centro_costo: e.centro_costo || null,
          doc_soporte:  e.doc_soporte,
          vr_debitos:   e.vr_debitos === '' ? 0 : e.vr_debitos,
          vr_creditos:  e.vr_creditos === '' ? 0 : e.vr_creditos,
        });
      }
      toast.success(`Guardadas ${existentes.length + nuevas.length} línea(s)`);
      const r = await getMovimiento({ cod_comprob: l0.cod_comprob, num_comprob: l0.num_comprob });
      setDetalle(d => ({ ...d, lineas: r.data, fecha: r.data[0]?.fecha || d.fecha }));
      setEdits(nuevoEdits(r.data));
      cargar();
    } catch (err) {
      const msg = err.response?.data?.detail;
      toast.error(Array.isArray(msg) ? msg.join(' · ') : (msg || 'Error al guardar los renglones'));
    } finally { setEditSaving(null); }
  };

  const totalPaginas = Math.ceil(total / pageSize);

  const handleOrden = (campo) => {
    setOrden(o => o.campo === campo
      ? { campo, dir: o.dir === 'asc' ? 'desc' : 'asc' }
      : { campo, dir: 'asc' });
    setPagina(1);
  };

  // Navegación con flechas en el listado: resalta la fila igual que el hover
  const moverFila = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if (e.repeat) { e.preventDefault(); return; } // un pressing = un solo renglón
    const n = asientos.length;
    if (!n) return;
    e.preventDefault();
    const actual = filaActiva;
    const siguiente = e.key === 'ArrowDown'
      ? (actual < 0 ? 0 : Math.min(actual + 1, n - 1))
      : (actual < 0 ? n - 1 : Math.max(actual - 1, 0));
    setFilaActiva(siguiente);
    if (tbodyRef.current && document.activeElement !== tbodyRef.current) {
      tbodyRef.current.focus({ preventScroll: true });
    }
    requestAnimationFrame(() => {
      tbodyRef.current?.querySelectorAll('tr[data-fila]')[siguiente]
        ?.scrollIntoView({ block: 'nearest' });
    });
  };

  const Encabezado = ({ campo, children, className, style }) => {
    const activo = orden.campo === campo;
    return (
      <th className={`${className || ''} ${activo ? 'text-primary' : ''}`}
        style={{
          cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap',
          ...style,
        }}
        onClick={() => handleOrden(campo)}>
        {children}
        {activo && <i className={`bi bi-arrow-${orden.dir === 'asc' ? 'up' : 'down'} ms-1`}></i>}
        {!activo && <i className="bi bi-arrow-down-up ms-1 opacity-25"></i>}
      </th>
    );
  };

  return (
    <MainLayout>
      <TopBar title="Asientos Contables" />
      <div className="p-4">
        <PageHeader title="Movimientos Contables"
          subtitle={`${total} movimiento(s) encontrado(s)`}>
          <button className="btn btn-success" disabled={!canAdd}
            onClick={() => navigate(initialPlantilla
              ? `/asientos/plantilla?plantilla=${initialPlantilla}`
              : '/asientos/nuevo')}>
            <i className="bi bi-plus-lg me-1"></i>Nuevo asiento
          </button>
        </PageHeader>

        <AvisoCierre />

        {/* Filtros */}
        <div className="card border-0 shadow-sm mb-3">
          <div className="card-body py-2">
            {/* Fila 1: Fechas, Comprobante, Nº Comp, Débitos/Créditos, Doc Ref/Soporte */}
            <div className="row g-2 align-items-end mb-2">
              <div className="col-md-3 col-lg-1">
                <label className="form-label small mb-1">Fecha desde</label>
                <input type="date" className="form-control form-control-sm"
                  value={filtros.fecha_desde}
                  onChange={e => {
                    const v = e.target.value;
                    const hasta = ultimoDiaDelMes(v);
                    setFiltros(f => ({ ...f, fecha_desde: v, ...(hasta ? { fecha_hasta: hasta } : {}) }));
                  }} />
              </div>
              <div className="col-md-3 col-lg-1">
                <label className="form-label small mb-1">Fecha hasta</label>
                <input type="date" className="form-control form-control-sm"
                  value={filtros.fecha_hasta}
                  onChange={e => setFiltros({...filtros, fecha_hasta: e.target.value})} />
              </div>
              <div className="col-md-6 col-lg-2">
                <label className="form-label small mb-1">Comprobante</label>
                <MultiSelect options={opciones.comprobantes} value={filtros.comprobante}
                  getKey={c => c.codigo} getLabel={c => c.codigo}
                  onChange={v => setFiltros(f => ({ ...f, comprobante: v }))} />
              </div>
              <div className="col-md-3 col-lg-1">
                <label className="form-label small mb-1">Nº desde</label>
                <input type="number" className="form-control form-control-sm"
                  value={filtros.num_comprob_min}
                  onChange={e => setFiltros({...filtros, num_comprob_min: e.target.value})} />
              </div>
              <div className="col-md-3 col-lg-1">
                <label className="form-label small mb-1">Nº hasta</label>
                <input type="number" className="form-control form-control-sm"
                  value={filtros.num_comprob_max}
                  onChange={e => setFiltros({...filtros, num_comprob_max: e.target.value})} />
              </div>
              <div className="col-md-3 col-lg-1">
                <label className="form-label small mb-1">Débito desde</label>
                <input type="number" step="any" className="form-control form-control-sm"
                  value={filtros.vr_debitos_min}
                  onChange={e => setFiltros({...filtros, vr_debitos_min: e.target.value})} />
              </div>
              <div className="col-md-3 col-lg-1">
                <label className="form-label small mb-1">Débito hasta</label>
                <input type="number" step="any" className="form-control form-control-sm"
                  value={filtros.vr_debitos_max}
                  onChange={e => setFiltros({...filtros, vr_debitos_max: e.target.value})} />
              </div>
              <div className="col-md-3 col-lg-1">
                <label className="form-label small mb-1">Crédito desde</label>
                <input type="number" step="any" className="form-control form-control-sm"
                  value={filtros.vr_creditos_min}
                  onChange={e => setFiltros({...filtros, vr_creditos_min: e.target.value})} />
              </div>
              <div className="col-md-3 col-lg-1">
                <label className="form-label small mb-1">Crédito hasta</label>
                <input type="number" step="any" className="form-control form-control-sm"
                  value={filtros.vr_creditos_max}
                  onChange={e => setFiltros({...filtros, vr_creditos_max: e.target.value})} />
              </div>
              <div className="col-md-6 col-lg-1">
                <label className="form-label small mb-1">Doc. Refe.</label>
                <input className="form-control form-control-sm"
                  placeholder="Buscar..."
                  value={filtros.doc_ref}
                  onChange={e => setFiltros({...filtros, doc_ref: e.target.value})} />
              </div>
              <div className="col-md-6 col-lg-1">
                <label className="form-label small mb-1">Doc. Soporte</label>
                <input className="form-control form-control-sm"
                  placeholder="Buscar..."
                  value={filtros.doc_soporte}
                  onChange={e => setFiltros({...filtros, doc_soporte: e.target.value})} />
              </div>
            </div>

            {/* Fila 2: Centro costo, Cuenta, Tercero, Observación, Acciones */}
            <div className="row g-2 align-items-end">
              <div className="col-md-6 col-lg-2">
                <label className="form-label small mb-1">Centro de costo</label>
                <MultiSelect options={opciones.centros} value={filtros.centro_costo}
                  getKey={cc => cc.codigo} getLabel={cc => `${cc.codigo} — ${cc.descripcion}`}
                  onChange={v => setFiltros(f => ({ ...f, centro_costo: v }))} />
              </div>
              <div className="col-md-6 col-lg-2">
                <label className="form-label small mb-1">Cuenta</label>
                <MultiSelect options={opciones.cuentas} value={filtros.cuenta}
                  getKey={c => c.codigo} getLabel={c => `${c.codigo} — ${c.descripcion}`}
                  onChange={v => setFiltros(f => ({ ...f, cuenta: v }))} />
              </div>
              <div className="col-md-6 col-lg-2">
                <label className="form-label small mb-1">Tercero</label>
                <MultiSelect options={opciones.terceros} value={filtros.tercero}
                  getKey={t => t.cedula} getLabel={t => `${t.cedula} — ${t.nombre_completo}`}
                  onChange={v => setFiltros(f => ({ ...f, tercero: v }))} />
              </div>
              <div className="col-md-6 col-lg-3">
                <label className="form-label small mb-1">Observación</label>
                <input className="form-control form-control-sm"
                  placeholder="Buscar en observación..."
                  value={filtros.observacion}
                  onChange={e => setFiltros({...filtros, observacion: e.target.value})} />
              </div>
              <div className="col-md-12 col-lg-3">
                <div className="d-flex align-items-end gap-2">
                  <div style={{minWidth:100}}>
                    <label className="form-label small mb-1">Líneas</label>
                    <input type="number" min={1} className="form-control form-control-sm text-center"
                      value={pageSize}
                      onChange={e => { const v = parseInt(e.target.value) || 1; setPageSize(v); }} />
                  </div>
                  <button className="btn btn-primary btn-sm flex-grow-1"
                    onClick={() => { setPagina(1); cargar(); }}>
                    <i className="bi bi-search me-1"></i>Buscar
                  </button>
                  <button className="btn btn-outline-secondary btn-sm"
                    title="Limpiar filtros"
                    onClick={() => { setFiltros(FILTROS_INICIALES); setPageSize(25); setPagina(1); }}>
                    <i className="bi bi-x"></i>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Tabla */}
        <div className="card border-0 shadow-sm">
          {loading ? <div className="p-4"><Spinner /></div> : (
            <>
              <div className="table-responsive" ref={tablaWrapRef} style={{maxHeight:'65vh', overflowY:'auto'}}>
                <table className="table table-sm mb-0 tabla-asientos" style={{width:anchosTabla.total}}>
                  <colgroup>
                    <col className="col-comp"   style={{width:anchosTabla.px[0]}} />
                    <col className="col-num"    style={{width:anchosTabla.px[1]}} />
                    <col className="col-fecha"  style={{width:anchosTabla.px[2]}} />
                    <col className="col-cta1"   style={{width:anchosTabla.px[3]}} />
                    <col className="col-cta2"   style={{width:anchosTabla.px[4]}} />
                    <col className="col-obs"    style={{width:anchosTabla.px[5]}} />
                    <col className="col-lineas" style={{width:anchosTabla.px[6]}} />
                    <col className="col-deb"    style={{width:anchosTabla.px[7]}} />
                    <col className="col-cre"    style={{width:anchosTabla.px[8]}} />
                    <col className="col-dif"    style={{width:anchosTabla.px[9]}} />
                    <col className="col-acc"    style={{width:anchosTabla.px[10]}} />
                  </colgroup>
                  <thead className="table-dark" style={{position:'sticky', top:0, zIndex:1}}>
                    <tr>
                      <Encabezado campo="cod_comprob">Comprob</Encabezado>
                      <Encabezado campo="num_comprob">Número</Encabezado>
                      <Encabezado campo="fecha">Fecha</Encabezado>
                      <th title="Cuenta del primer renglón y descripción (15 caracteres)">
                        Cuenta 1
                      </th>
                      <th title="Cuenta del segundo renglón y descripción (15 caracteres)">
                        Cuenta 2
                      </th>
                      <th title="Observación del primer renglón">Observación</th>
                      <Encabezado campo="num_lineas" className="text-center">Nº líneas</Encabezado>
                      <Encabezado campo="total_debitos" className="text-end">Débitos</Encabezado>
                      <Encabezado campo="total_creditos" className="text-end">Créditos</Encabezado>
                      <Encabezado campo="diferencia" className="text-end">Diferencia</Encabezado>
                      <th className="text-center actions-col">Acciones</th>
                    </tr>
                  </thead>
                  <tbody ref={tbodyRef} tabIndex={0} onKeyDown={moverFila}
                    onFocus={() => setFilaActiva(f => f < 0 && asientos.length ? 0 : f)}
                    style={{ outline: 'none' }}>
                    {asientos.length === 0 && (
                      <tr><td colSpan={11} className="text-center text-muted py-4">
                        Sin movimientos para los filtros seleccionados
                      </td></tr>
                    )}
                    {asientos.map((a, idx) => {
                      const dif = Math.abs((parseFloat(a.total_debitos)||0) - (parseFloat(a.total_creditos)||0));
                      const descuadrado = dif >= 0.01;
                      const cta1 = a.cuenta1
                        ? `${a.cuenta1} ${(a.cuenta1_desc || '').slice(0,15)}`.trim()
                        : '';
                      const cta2 = a.cuenta2
                        ? `${a.cuenta2} ${(a.cuenta2_desc || '').slice(0,15)}`.trim()
                        : '';
                      const obs = a.observacion1 || '';
                      return (
                      <tr key={`${a.cod_comprob}-${a.num_comprob}`}
                          data-fila={idx}
                          className={`${descuadrado ? 'table-danger fw-bold' : ''} ${filaActiva === idx ? 'fila-activa' : ''}`.trim()}
                          onMouseEnter={() => setFilaActiva(idx)}
                          onClick={() => setFilaActiva(idx)}>
                        <td><code className="small">{a.cod_comprob}</code></td>
                        <td className="small">{a.num_comprob}</td>
                        <td className="small fecha-cell">{formatDate(a.fecha)}</td>
                        <td className="small cuenta-cell" title={cta1}>{cta1 || '—'}</td>
                        <td className="small font-monospace cuenta-cell" title={cta2}>{cta2 || '—'}</td>
                        <td className="small" title={obs}><span className="obs-text">{obs || '—'}</span></td>
                        <td className="text-center small">{a.num_lineas}</td>
                        <td className="text-end small">{formatMoney(a.total_debitos)}</td>
                        <td className="text-end small">{formatMoney(a.total_creditos)}</td>
                        <td className="text-end small">
                          {descuadrado ? (
                            <span className="text-danger fw-bold">
                              <i className="bi bi-exclamation-triangle-fill me-1"></i>
                              {formatMoney(dif)}
                            </span>
                          ) : (
                            <span className="text-success">
                              <i className="bi bi-check-circle-fill me-1"></i>
                              {formatMoney(0)}
                            </span>
                          )}
                        </td>
                        <td className="text-center actions-col">
                          <div className="btn-group btn-group-sm">
                            <button className="btn btn-outline-primary"
                              onClick={() => handleVer(a)} title="Ver detalle">
                              <i className="bi bi-eye"></i>
                            </button>
                            <button className="btn btn-outline-danger"
                              disabled={!canDel || a.editable === false}
                              onClick={() => abrirEliminar(a)}
                              title={a.editable === false
                                ? 'No puede eliminar: contiene datos restringidos para su rol'
                                : 'Eliminar'}>
                              <i className="bi bi-trash"></i>
                            </button>
                            <button className="btn btn-outline-warning"
                              disabled={!canAnular || a.editable === false}
                              onClick={() => setAnular({ show:true, cod_comprob:a.cod_comprob, num_comprob:a.num_comprob, ok:'', loading:false })}
                              title={a.editable === false
                                ? 'No puede anular: contiene datos restringidos para su rol'
                                : 'Anular'}>
                              <i className="bi bi-slash-circle"></i>
                            </button>
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {/* Paginación */}
              {totalPaginas > 1 && (
                <div className="card-footer d-flex justify-content-between align-items-center">
                  <span className="small text-muted">Página {pagina} de {totalPaginas}</span>
                  <div className="btn-group btn-group-sm">
                    <button className="btn btn-outline-secondary"
                      disabled={pagina === 1} onClick={() => setPagina(p => p - 1)}>
                      <i className="bi bi-chevron-left"></i>
                    </button>
                    <button className="btn btn-outline-secondary"
                      disabled={pagina >= totalPaginas} onClick={() => setPagina(p => p + 1)}>
                      <i className="bi bi-chevron-right"></i>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Modal detalle */}
      {detalle.show && (
        <div className="modal fade show d-block" tabIndex="-1" style={{backgroundColor:'rgba(0,0,0,.5)'}}
          onClick={() => { setDetalle(d => ({ ...d, show:false })); setEditando(false); setEdits({}); }}>
          <div className="modal-dialog modal-fullscreen modal-dialog-scrollable" onClick={e => e.stopPropagation()}>
            <div className="modal-content">
              <div className="modal-header" style={{justifyContent:'flex-start'}}>
                <h6 className="modal-title">
                  <i className="bi bi-journal-text me-2 text-success"></i>
                  Movimiento {detalle.titulo}
                  {detalle.lineas.some(l => l.editable === false) && (
                    <span className="badge bg-warning text-dark ms-2 small">
                      <i className="bi bi-lock me-1"></i>Con renglones de solo lectura
                    </span>
                  )}
                  {!editando && detalle.fecha && (
                    <span className="text-muted ms-2 small">· Fecha del documento: {formatDate(detalle.fecha)}</span>
                  )}
                  {editando && (
                    <span className="d-inline-flex align-items-center ms-2 gap-2">
                      <span className="text-muted small">· Fecha del documento:</span>
                      <input type="date" className="form-control form-control-sm" style={{maxWidth:155}}
                        value={edits[detalle.lineas[0]?.id]?.fecha || ''}
                        onChange={ev => setFechaMov(ev.target.value)} />
                      {hasControl('guardar_fecha') && (
                        <button className="btn btn-success btn-sm" title="Guardar fecha"
                          disabled={editSaving !== null}
                          onClick={guardarFecha}>
                          {editSaving === 'fecha'
                            ? <span className="spinner-border spinner-border-sm"></span>
                            : <i className="bi bi-check-lg"></i>}
                        </button>
                      )}
                    </span>
                  )}
                </h6>
                {detalle.lineas.length > 0 && (
                  <div className="d-flex align-items-center gap-3 ms-auto me-3" style={{fontSize:12}}>
                    <span className="fw-semibold">
                      Débitos: <span className="text-success">{formatMoney(totalDeb)}</span>
                    </span>
                    <span className="fw-semibold">
                      Créditos: <span className="text-primary">{formatMoney(totalCre)}</span>
                    </span>
                    <span className={`fw-bold ${Math.abs(diferencia) < 0.01 ? 'text-success' : 'text-danger'}`}>
                      {Math.abs(diferencia) < 0.01
                        ? <><i className="bi bi-check-circle-fill me-1"></i>0.00</>
                        : <>Dif: {formatMoney(diferencia)}</>}
                    </span>
                  </div>
                )}
                {hasControl('guardar_todo') && editando && (
                  <button className="btn btn-success btn-sm" style={{marginLeft:20}}
                    title="Guardar todos los renglones"
                    disabled={editSaving !== null}
                    onClick={guardarTodos}>
                    {editSaving === 'todos'
                      ? <span className="spinner-border spinner-border-sm"></span>
                      : <><i className="bi bi-check2-all me-1"></i>Guardar todos</>}
                  </button>
                )}
                {editando && (
                  <button className="btn btn-outline-success btn-sm" style={{marginLeft:10}}
                    title="Adicionar registro"
                    disabled={editSaving !== null}
                    onClick={adicionarRegistro}>
                    <i className="bi bi-plus-lg me-1"></i>Adicionar registro
                  </button>
                )}
                {hasControl('editar_movimiento') && (
                  <button className="btn btn-sm btn-primary" style={{marginLeft:50}}
                    onClick={() => editando ? setEditando(false) : abrirEdicion()}>
                    {editando
                      ? <><i className="bi bi-check-lg me-1"></i>Terminar edición</>
                      : <><i className="bi bi-pencil me-1"></i>Editar</>}
                  </button>
                )}
                <button type="button" className="btn-close ms-auto"
                  onClick={() => { setDetalle(d => ({ ...d, show:false })); setEditando(false); setEdits({}); }}></button>
              </div>
              <div className="modal-body d-flex flex-column p-0">
                {detalle.loading ? <div className="p-4"><Spinner /></div> : (
                  <div className="table-responsive flex-grow-1">
                    {editando && (
                      <div className="d-flex align-items-center gap-2 px-3 py-2 bg-light border-bottom">
                        <i className="bi bi-info-circle text-primary"></i>
                        <span className="small">
                          Edite cualquier dato de cada línea. Los campos clave
                          <code> CodComprob / NumComprob / ItemComprob </code> no son editables.
                          La <strong>fecha</strong> se aplica a todo el movimiento.
                        </span>
                      </div>
                    )}
                    <table className="table table-sm table-striped mb-0"
                      style={{ tableLayout:'fixed', width:'100%', minWidth:1026 }}>
                      <thead className="table-light" style={{position:'sticky', top:0, zIndex:1}}>
                        <tr>
                          <th className="text-center" style={{width:42}}>Item</th>
                          <th style={{width:90}}>Cuenta</th>
                          <th style={{width:78}}>Descripción</th>
                          <th style={{width:85}}>Cédula</th>
                          <th style={{width:78}}>Tercero</th>
                          <th style={{width:140}}>Observación</th>
                          <th style={{width:75}}>Doc ref.</th>
                          <th style={{width:78}}>Doc soporte</th>
                          <th style={{width:140}}>C. costo</th>
                          <th className="text-end" style={{width:110}}>Débito</th>
                          <th className="text-end" style={{width:110}}>Crédito</th>
                          {editando && <th className="text-center" style={{width:125}}>Acción</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {detalle.lineas.length === 0 && (
                          <tr><td colSpan={editando ? 12 : 11} className="text-center text-muted py-3">Sin líneas</td></tr>
                        )}
                        {detalle.lineas.map(l => {
                          const e = edits[l.id];
                          const bloqueada = l.editable === false;
                          const ed = editando && e && !bloqueada;
                          return (
                            <tr key={l.id} title={bloqueada
                              ? 'Renglon de solo lectura: contiene un dato no permitido para su rol'
                              : undefined}>
                              <td className="text-center small">
                                {l.item_comprob}
                                {bloqueada && <i className="bi bi-lock ms-1 text-warning-emphasis"
                                  title="Solo lectura para su rol"></i>}
                              </td>
                              <td>
                                {ed ? (
                                  <div className="input-group input-group-sm">
                                    <input className="form-control form-control-sm font-monospace"
                                      value={e.cuenta} placeholder="Código"
                                      onChange={ev => setEdit(l.id, 'cuenta', ev.target.value)}
                                      onKeyDown={ev => f3Cuenta(ev, l.id)}
                                      title="F3 para buscar" />
                                    <button className="btn btn-outline-secondary btn-sm" tabIndex={-1}
                                      onClick={() => buscador.abrir('cuenta', l.id, (item, ctx) =>
                                        setEdit(ctx, 'cuenta', item.codigo))}>
                                      <i className="bi bi-search" style={{fontSize:10}}></i>
                                    </button>
                                  </div>
                                ) : <code>{l.cuenta}</code>}
                              </td>
                              <td className="small">
                                <span className="d-block text-truncate" style={{fontSize:'80%', minWidth:0}}
                                  title={ed ? descCuenta(e.cuenta) : l.cuenta_descripcion}>
                                  {ed ? descCuenta(e.cuenta) : l.cuenta_descripcion}
                                </span>
                              </td>
                              <td>
                                {ed ? (
                                  <div className="input-group input-group-sm">
                                    <input className="form-control form-control-sm"
                                      value={e.cedula} placeholder="Código"
                                      onChange={ev => setEdit(l.id, 'cedula', ev.target.value)}
                                      onKeyDown={ev => f3Tercero(ev, l.id)}
                                      title="F3 para buscar" />
                                    <button className="btn btn-outline-secondary btn-sm" tabIndex={-1}
                                      onClick={() => buscador.abrir('tercero', l.id, (item, ctx) =>
                                        setEdit(ctx, 'cedula', item.cedula))}>
                                      <i className="bi bi-search" style={{fontSize:10}}></i>
                                    </button>
                                  </div>
                                ) : (l.cedula || '')}
                              </td>
                              <td className="small">
                                <span className="d-block text-truncate" style={{fontSize:'80%', minWidth:0}}
                                  title={ed ? nombreTerc(e.cedula) : (l.tercero_nombre || '')}>
                                  {ed ? nombreTerc(e.cedula) : (l.tercero_nombre || '')}
                                </span>
                              </td>
                              <td style={{ verticalAlign:'top' }}>
                                {ed ? (
                                  <textarea className="form-control form-control-sm" rows={2}
                                    maxLength={200} style={{ resize:'vertical', minHeight:36 }}
                                    value={e.observacion}
                                    onChange={ev => setEdit(l.id, 'observacion', ev.target.value)} />
                                ) : (
                                  <span className="d-block small" title={l.observacion || ''}
                                    style={{ whiteSpace:'normal', overflowWrap:'anywhere', lineHeight:1.25 }}>
                                    {l.observacion || ''}
                                  </span>
                                )}
                              </td>
                              <td>
                                {ed ? (
                                  <input className="form-control form-control-sm" maxLength={14}
                                    value={e.doc_ref}
                                    onChange={ev => setEdit(l.id, 'doc_ref', ev.target.value)} />
                                ) : (l.doc_ref || '')}
                              </td>
                              <td>
                                {ed ? (
                                  <input className="form-control form-control-sm" maxLength={15}
                                    value={e.doc_soporte}
                                    onChange={ev => setEdit(l.id, 'doc_soporte', ev.target.value)} />
                                ) : (l.doc_soporte || '')}
                              </td>
                              <td>
                                {ed ? (
                                  <div className="d-flex flex-nowrap align-items-center gap-1">
                                    <input className="form-control form-control-sm font-monospace"
                                      style={{flex:'0 0 105px', width:105, minWidth:105, maxWidth:105}}
                                      value={e.centro_costo} placeholder="CC"
                                      onChange={ev => setEdit(l.id, 'centro_costo', ev.target.value)}
                                      onKeyDown={ev => f3CC(ev, l.id)}
                                      title={e.centro_costo || 'F3 para buscar'} />
                                    {(descCentro(e.centro_costo)
                                      || (e.centro_costo && e.centro_costo === l.centro_costo ? l.cc_descripcion : '')) && (
                                      <span className="small text-truncate flex-grow-1"
                                        style={{fontSize:'80%', minWidth:0}}
                                        title={descCentro(e.centro_costo) || l.cc_descripcion}>
                                        {descCentro(e.centro_costo)
                                          || (e.centro_costo === l.centro_costo ? l.cc_descripcion : '')}
                                      </span>
                                    )}
                                    <button className="btn btn-outline-secondary btn-sm px-1 flex-shrink-0" tabIndex={-1}
                                      onClick={() => buscador.abrir('cc', l.id, (item, ctx) =>
                                        setEdit(ctx, 'centro_costo', item.codigo))}>
                                      <i className="bi bi-search" style={{fontSize:10}}></i>
                                    </button>
                                  </div>
                                ) : (l.centro_costo || '') && (
                                  <div className="small d-flex flex-nowrap align-items-center gap-1">
                                    <code>{l.centro_costo}</code>
                                    {(l.cc_descripcion || descCentro(l.centro_costo)) && (
                                      <span className="text-muted text-truncate"
                                        title={l.cc_descripcion || descCentro(l.centro_costo)}>
                                        {l.cc_descripcion || descCentro(l.centro_costo)}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="text-end">
                                {ed ? (
                                  <input type="text" inputMode="decimal" className="form-control form-control-sm text-end"
                                    value={e.vr_debitos}
                                    onChange={ev => setEdit(l.id, 'vr_debitos', ev.target.value)} />
                                ) : (l.vr_debitos ? formatMoney(l.vr_debitos) : '')}
                              </td>
                              <td className="text-end">
                                {ed ? (
                                  <input type="text" inputMode="decimal" className="form-control form-control-sm text-end"
                                    value={e.vr_creditos}
                                    onChange={ev => setEdit(l.id, 'vr_creditos', ev.target.value)} />
                                ) : (l.vr_creditos ? formatMoney(l.vr_creditos) : '')}
                              </td>
                              {editando && hasControl('guardar_renglon') && !bloqueada && (
                                <td className="text-center">
                                  <div className="d-flex justify-content-center flex-nowrap gap-0">
                                    <button className="btn btn-primary btn-sm px-1"
                                      title="Guardar renglón"
                                      disabled={editSaving === l.id}
                                      onClick={() => guardarLinea(l)}>
                                      {editSaving === l.id
                                        ? <span className="spinner-border spinner-border-sm"></span>
                                        : <i className="bi bi-check-lg"></i>}
                                    </button>
                                    <button className="btn btn-outline-success btn-sm px-1"
                                      title="Duplicar renglón"
                                      disabled={editSaving !== null}
                                      onClick={() => duplicarLinea(l)}>
                                      <i className="bi bi-copy"></i>
                                    </button>
                                    <div className="btn-group btn-group-sm">
                                      <button className="btn btn-outline-secondary px-1" title="Subir renglón (intercambia datos con el superior)"
                                        disabled={l === detalle.lineas[0] || editSaving !== null}
                                        onClick={() => moverRenglon(l.id, -1)}>
                                        <i className="bi bi-chevron-up"></i>
                                      </button>
                                      <button className="btn btn-outline-secondary px-1" title="Bajar renglón (intercambia datos con el inferior)"
                                        disabled={l === detalle.lineas[detalle.lineas.length - 1] || editSaving !== null}
                                        onClick={() => moverRenglon(l.id, 1)}>
                                        <i className="bi bi-chevron-down"></i>
                                      </button>
                                    </div>
                                  </div>
                                </td>
                              )}
                              {editando && bloqueada && (
                                <td className="text-center">
                                  <span className="text-muted small">
                                    <i className="bi bi-lock me-1"></i>Solo lectura
                                  </span>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button className="btn btn-secondary btn-sm"
                  onClick={() => { setDetalle(d => ({ ...d, show:false })); setEditando(false); setEdits({}); }}>
                  Cerrar</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Anular */}
      {anular.show && (
        <div className="modal fade show d-block" tabIndex="-1" style={{backgroundColor:'rgba(0,0,0,.5)'}}
          onClick={() => !anular.loading && setAnular({ show:false, cod_comprob:'', num_comprob:'', ok:'', loading:false })}>
          <div className="modal-dialog modal-dialog-centered" onClick={e => e.stopPropagation()}>
            <div className="modal-content">
              <div className="modal-header bg-warning">
                <h6 className="modal-title fw-bold">
                  <i className="bi bi-slash-circle me-2"></i>Anular movimiento
                </h6>
                <button type="button" className="btn-close" disabled={anular.loading}
                  onClick={() => setAnular({ show:false, cod_comprob:'', num_comprob:'', ok:'', loading:false })}></button>
              </div>
              <div className="modal-body">
                <p className="mb-3">
                  Se anulará el movimiento <strong>{anular.cod_comprob}-{anular.num_comprob}</strong>.
                  Todos los valores serán puestos en cero y la observación se marcará como "ANULADO".
                </p>
                <p className="text-danger fw-semibold mb-2">
                  <i className="bi bi-exclamation-triangle me-1"></i>Esta acción es definitiva.
                </p>
                <label className="form-label small fw-semibold">Escriba <code>Ok</code> para confirmar:</label>
                <input className="form-control" autoFocus
                  placeholder="Ok"
                  value={anular.ok}
                  disabled={anular.loading}
                  onChange={e => setAnular(a => ({ ...a, ok: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter' && anular.ok.trim().toUpperCase() === 'OK') handleAnular(); }}
                />
              </div>
              <div className="modal-footer">
                <button className="btn btn-secondary btn-sm" disabled={anular.loading}
                  onClick={() => setAnular({ show:false, cod_comprob:'', num_comprob:'', ok:'', loading:false })}>
                  Cancelar
                </button>
                <button className="btn btn-warning btn-sm fw-semibold"
                  disabled={anular.loading || anular.ok.trim().toUpperCase() !== 'OK'}
                  onClick={handleAnular}>
                  {anular.loading
                    ? <><span className="spinner-border spinner-border-sm me-1"></span>Anulando...</>
                    : <><i className="bi bi-slash-circle me-1"></i>Anular</>}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    {/* Modal Eliminar */}
      {eliminar.show && (
        <div className="modal fade show d-block" tabIndex="-1" style={{backgroundColor:'rgba(0,0,0,.5)'}}
          onClick={() => !eliminar.loading && setEliminar({ show:false, cod_comprob:'', num_comprob:'', ok:'', loading:false })}>
          <div className="modal-dialog modal-dialog-centered" onClick={e => e.stopPropagation()}>
            <div className="modal-content">
              <div className="modal-header bg-danger text-white">
                <h6 className="modal-title fw-bold">
                  <i className="bi bi-trash me-2"></i>Eliminar movimiento
                </h6>
                <button type="button" className="btn-close btn-close-white" disabled={eliminar.loading}
                  onClick={() => setEliminar({ show:false, cod_comprob:'', num_comprob:'', ok:'', loading:false })}></button>
              </div>
              <div className="modal-body">
                <p className="mb-3">
                  Se eliminará el movimiento <strong>{eliminar.cod_comprob}-{eliminar.num_comprob}</strong>
                  y todas sus líneas.
                </p>
                <p className="text-danger fw-semibold mb-2">
                  <i className="bi bi-exclamation-triangle me-1"></i>Esta acción es definitiva e irreversible.
                </p>
                <label className="form-label small fw-semibold">Escriba <code>Ok</code> para confirmar:</label>
                <input className="form-control" autoFocus
                  placeholder="Ok"
                  value={eliminar.ok}
                  disabled={eliminar.loading}
                  onChange={e => setEliminar(a => ({ ...a, ok: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter' && eliminar.ok.trim().toUpperCase() === 'OK') handleConfirmaEliminar(); }}
                />
              </div>
              <div className="modal-footer">
                <button className="btn btn-secondary btn-sm" disabled={eliminar.loading}
                  onClick={() => setEliminar({ show:false, cod_comprob:'', num_comprob:'', ok:'', loading:false })}>
                  Cancelar
                </button>
                <button className="btn btn-danger btn-sm fw-semibold"
                  disabled={eliminar.loading || eliminar.ok.trim().toUpperCase() !== 'OK'}
                  onClick={handleConfirmaEliminar}>
                  {eliminar.loading
                    ? <><span className="spinner-border spinner-border-sm me-1"></span>Eliminando...</>
                    : <><i className="bi bi-trash me-1"></i>Eliminar</>}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      <ModalBuscador {...buscador.modalProps(datosBuscador())} />
    </MainLayout>
  );
}
