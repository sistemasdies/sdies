import { useEffect, useMemo, useState } from 'react';
import MainLayout from '../../components/layout/MainLayout';
import TopBar from '../../components/layout/TopBar';
import PageHeader from '../../components/common/PageHeader';
import MultiSelect from '../../components/common/MultiSelect';
import { previewCorreccion, aplicarCorreccion, eliminarCorreccion, getBorradoDuro, ejecutarBorradoDuro } from '../../api/correccionDatos';
import { getCuentas } from '../../api/cuentas';
import { getCentrosCosto } from '../../api/centrosCosto';
import { getTerceros } from '../../api/terceros';
import { getComprobantes } from '../../api/comprobantes';
import { getPlantillas } from '../../api/plantillas';
import { getEstados } from '../../api/estados';
import { getCongregaciones } from '../../api/congregaciones';
import { formatDate } from '../../utils/formato';
import toast from 'react-hot-toast';

const TABLAS = [
  { id: 'movicont',       label: 'Movimientos (MoviCont)',  icon: 'bi-journal-text' },
  { id: 'plantillas',     label: 'Plantillas (títulos)',    icon: 'bi-journals' },
  { id: 'det_plantillas', label: 'Detalle de Plantillas',   icon: 'bi-list-ul' },
  { id: 'terceros',       label: 'Terceros',                icon: 'bi-people' },
  { id: 'membresia',      label: 'Membresía',               icon: 'bi-person-badge' },
];

const FILTROS_DEFAULT = {
  movicont: {
    fecha_desde: '', fecha_hasta: '', comprobante: [], cuenta: [], centro_costo: [],
    cedula: [], doc_ref: '', doc_soporte: '', observacion: '',
    num_min: '', num_max: '', deb_min: '', deb_max: '', cre_min: '', cre_max: '',
  },
  plantillas: { cod_plantilla: '', nombre: '', descripcion: '', comprobante: [] },
  det_plantillas: {
    plantilla: [], item: '', cuenta: [], doc_ref: '', observacion: '', tipo_mov: '',
    cedula: [], centro_costo: [], comentarios: '', doc_soporte: '', valor: '', base: '',
  },
  terceros: {
    cedula: '', tipo_persona: '', nombre1: '', nombre2: '', apellido1: '', apellido2: '',
    razon_social: '', direccion: '', barrio: '', email: '', telefono1: '', celular: '', sexo: '',
  },
  membresia: {
    cedula: '', nombre: '', estado: '', congregacion: '', estado_civil: '',
    sw_bautizado: '', sw_promesado: '',
  },
};

const PISTA_TABLA = {
  movicont:       'Movimientos contables (cabecera y líneas en una sola tabla).',
  plantillas:     'Títulos de plantillas contables.',
  det_plantillas: 'Renglones de las plantillas contables.',
  terceros:       'Maestro de terceros (personas naturales y jurídicas).',
  membresia:      'Datos eclesiales de los miembros.',
};

export default function CorreccionDatosPage() {
  const [tabla, setTabla]       = useState('movicont');
  const [filtros, setFiltros]   = useState(FILTROS_DEFAULT.movicont);
  const [opciones, setOpciones] = useState({
    cuentas: [], centros: [], terceros: [], comprobantes: [], plantillas: [],
    estados: [], congregaciones: [],
  });
  const [preview, setPreview]   = useState(null);
  const [pagina, setPagina]     = useState(1);
  const [tamanoPagina, setTamanoPagina] = useState(100);
  const [accion, setAccion]     = useState(null); // 'modificar' | 'eliminar' | null
  const [campo, setCampo]       = useState('');
  const [valor, setValor]       = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [confirmDelete, setConfirmDelete] = useState('');
  const [cargando, setCargando] = useState(false);
  const [aplicando, setAplicando] = useState(false);
  const [eliminando, setEliminando] = useState(false);
  const [bd, setBd] = useState({
    open: false, loading: false, preview: null, confirm: '', ejecutando: false, result: null,
  });

  useEffect(() => {
    getCuentas({ page_size: 10000 }).then(r => setOpciones(o => ({ ...o, cuentas: r.data.results || r.data }))).catch(() => {});
    getCentrosCosto().then(r => setOpciones(o => ({ ...o, centros: r.data.results || r.data }))).catch(() => {});
    getTerceros({ page_size: 10000 }).then(r => setOpciones(o => ({ ...o, terceros: r.data.results || r.data }))).catch(() => {});
    getComprobantes().then(r => setOpciones(o => ({ ...o, comprobantes: r.data.results || r.data }))).catch(() => {});
    getPlantillas().then(r => setOpciones(o => ({ ...o, plantillas: r.data.results || r.data }))).catch(() => {});
    getEstados().then(r => setOpciones(o => ({ ...o, estados: r.data.results || r.data }))).catch(() => {});
    getCongregaciones().then(r => setOpciones(o => ({ ...o, congregaciones: r.data.results || r.data }))).catch(() => {});
  }, []);

  const cambiarTabla = (t) => {
    setTabla(t);
    setFiltros(FILTROS_DEFAULT[t]);
    setPreview(null);
    setPagina(1);
    setAccion(null);
    setCampo('');
    setValor('');
    setConfirmText('');
    setConfirmDelete('');
  };

  const setFiltro = (k, v) => {
    setFiltros(f => ({ ...f, [k]: v }));
    setPreview(null);
    setPagina(1);
    setAccion(null);
    setConfirmDelete('');
  };

  const buscar = async (opts = {}) => {
    const paginaPedida = opts.pagina ?? 1;
    const tam = opts.tamano ?? tamanoPagina;
    const limpiar = opts.limpiar ?? true;
    try {
      setCargando(true);
      const res = await previewCorreccion({ tabla, filtros, pagina: paginaPedida, tamano: tam });
      setPreview(res.data);
      setPagina(res.data.pagina);
      if (limpiar) {
        setAccion(null);
        setCampo('');
        setValor('');
        setConfirmDelete('');
      }
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Error al buscar registros');
    } finally {
      setCargando(false);
    }
  };

  const irPagina = (p) => {
    if (!preview) return;
    const destino = Math.min(Math.max(p, 1), preview.total_paginas);
    if (destino !== preview.pagina) buscar({ pagina: destino, limpiar: false });
  };

  const cambiarTamano = (n) => {
    setTamanoPagina(n);
    buscar({ pagina: 1, tamano: n, limpiar: false });
  };

  const campoDef = useMemo(
    () => preview?.campos_editables?.find(c => c.campo === campo) || null,
    [preview, campo]
  );

  const valorValido = () => {
    if (!campoDef) return false;
    if (campoDef.tipo === 'texto') return true;
    if (campoDef.tipo === 'booleano') return valor !== '';
    return String(valor).trim() !== '';
  };

  const puedeAplicar = accion === 'modificar' && valorValido() && confirmText.trim().toUpperCase() === 'CONFIRMAR' && !aplicando;
  const puedeEliminar = accion === 'eliminar' && confirmDelete.trim().toUpperCase() === 'ELIMINAR' && !eliminando;

  const aplicar = async () => {
    if (!puedeAplicar) return;
    try {
      setAplicando(true);
      const res = await aplicarCorreccion({
        tabla, filtros, campo, valor, confirmacion: confirmText,
      });
      toast.success(`Se actualizaron ${res.data.actualizados} registro(s).`);
      setAccion(null);
      setCampo('');
      setValor('');
      setConfirmText('');
      buscar();
    } catch (e) {
      const d = e.response?.data?.detail;
      toast.error(Array.isArray(d) ? d.join(' ') : (d || 'Error al aplicar los cambios'));
    } finally {
      setAplicando(false);
    }
  };

  const eliminar = async () => {
    if (!puedeEliminar) return;
    try {
      setEliminando(true);
      const res = await eliminarCorreccion({
        tabla, filtros, confirmacion: confirmDelete,
      });
      const { eliminados = 0, protegidos = 0 } = res.data || {};
      toast.success(`Se eliminaron definitivamente ${eliminados} registro(s).`);
      if (protegidos > 0) {
        toast.error(`${protegidos} registro(s) no se eliminaron porque están en uso (protegidos).`);
      }
      setAccion(null);
      setConfirmDelete('');
      buscar();
    } catch (e) {
      const d = e.response?.data?.detail;
      toast.error(Array.isArray(d) ? d.join(' ') : (d || 'Error al ejecutar el borrado duro'));
    } finally {
      setEliminando(false);
    }
  };

  const cancelarSeleccion = () => {
    setPreview(null);
    setAccion(null);
    setCampo('');
    setValor('');
    setConfirmText('');
    setConfirmDelete('');
  };

  const cellValor = (col, fila) => {
    const v = fila[col.key];
    if (v === null || v === undefined || v === '') return '';
    if (col.key === 'fecha') return formatDate(v);
    return v;
  };

  const abrirBorradoDuro = async () => {
    setBd({ open: true, loading: true, preview: null, confirm: '', ejecutando: false, result: null });
    try {
      const res = await getBorradoDuro();
      setBd(b => ({ ...b, loading: false, preview: res.data }));
    } catch (e) {
      setBd(b => ({ ...b, loading: false }));
      toast.error(e.response?.data?.detail || 'Error al consultar los registros');
    }
  };

  const ejecutarBd = async () => {
    if (bd.confirm.trim().toUpperCase() !== 'BORRAR' || bd.ejecutando) return;
    try {
      setBd(b => ({ ...b, ejecutando: true }));
      const res = await ejecutarBorradoDuro(bd.confirm);
      setBd(b => ({ ...b, ejecutando: false, result: res.data, confirm: '' }));
      toast.success(`${res.data.total_eliminados} registro(s) eliminados definitivamente.`);
    } catch (e) {
      setBd(b => ({ ...b, ejecutando: false }));
      const d = e.response?.data?.detail;
      toast.error(Array.isArray(d) ? d.join(' ') : (d || 'Error al ejecutar el borrado duro'));
    }
  };

  return (
    <MainLayout>
      <TopBar title="Corrección de Datos" />
      <div className="p-4">
        <PageHeader title="Corrección de Datos"
          subtitle="Modificación y eliminación masiva de registros — filtre, confirme y aplique un cambio en bloque">
        </PageHeader>

        <div className="alert alert-warning border-0">
          <i className="bi bi-exclamation-triangle me-2"></i>
          Esta herramienta <strong>sobrescribe un campo en todos los registros que cumplan los filtros</strong> o
          <strong> los elimina definitivamente</strong>. Revise la vista previa y confirme antes de aplicar.
          La operación queda registrada en la bitácora.
        </div>

        {/* Paso 1: tabla */}
        <div className="card border-0 shadow-sm mb-3">
          <div className="card-body">
            <div className="text-muted small fw-semibold mb-2">1. Elija la tabla</div>
            <div className="d-flex justify-content-between align-items-start flex-wrap gap-3">
              <div>
                <div className="btn-group flex-wrap">
                  {TABLAS.map(t => (
                    <button key={t.id} type="button"
                      className={`btn btn-sm ${tabla === t.id ? 'btn-success' : 'btn-outline-secondary'}`}
                      onClick={() => cambiarTabla(t.id)}>
                      <i className={`bi ${t.icon} me-1`}></i>{t.label}
                    </button>
                  ))}
                </div>
                <div className="text-muted small mt-2">{PISTA_TABLA[tabla]}</div>
              </div>
              <div className="text-md-end">
                <button type="button" className="btn btn-outline-danger btn-sm"
                  onClick={abrirBorradoDuro}>
                  <i className="bi bi-trash-fill me-1"></i>Borrado Duro
                </button>
                <div className="text-muted small mt-1" style={{ maxWidth: 280 }}>
                  Elimina definitivamente los registros con borrado suave de todas las tablas.
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Paso 2: filtros */}
        <div className="card border-0 shadow-sm mb-3">
          <div className="card-body">
            <div className="text-muted small fw-semibold mb-3">2. Filtre los registros a modificar o eliminar</div>

            {tabla === 'movicont' && (
              <>
                <div className="row g-2 mb-2">
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Fecha desde</label>
                    <input type="date" className="form-control form-control-sm"
                      value={filtros.fecha_desde} onChange={e => setFiltro('fecha_desde', e.target.value)} />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Fecha hasta</label>
                    <input type="date" className="form-control form-control-sm"
                      value={filtros.fecha_hasta} onChange={e => setFiltro('fecha_hasta', e.target.value)} />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Comprobante</label>
                    <MultiSelect options={opciones.comprobantes} value={filtros.comprobante}
                      onChange={v => setFiltro('comprobante', v)}
                      getKey={c => c.codigo} getLabel={c => `${c.codigo} - ${c.descripcion}`} />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Cuenta</label>
                    <MultiSelect options={opciones.cuentas} value={filtros.cuenta}
                      onChange={v => setFiltro('cuenta', v)}
                      getKey={c => c.codigo} getLabel={c => `${c.codigo} - ${c.descripcion}`} />
                  </div>
                </div>
                <div className="row g-2 mb-2">
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Centro de costo</label>
                    <MultiSelect options={opciones.centros} value={filtros.centro_costo}
                      onChange={v => setFiltro('centro_costo', v)}
                      getKey={c => c.codigo} getLabel={c => `${c.codigo} - ${c.descripcion}`} />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Cedula</label>
                    <MultiSelect options={opciones.terceros} value={filtros.cedula}
                      onChange={v => setFiltro('cedula', v)}
                      getKey={c => c.cedula} getLabel={c => `${c.cedula} - ${c.nombre_completo}`} />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Doc. referencia contiene</label>
                    <input className="form-control form-control-sm" value={filtros.doc_ref}
                      onChange={e => setFiltro('doc_ref', e.target.value)} />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Doc. soporte contiene</label>
                    <input className="form-control form-control-sm" value={filtros.doc_soporte}
                      onChange={e => setFiltro('doc_soporte', e.target.value)} />
                  </div>
                </div>
                <div className="row g-2 mb-2">
                  <div className="col-md-6">
                    <label className="form-label small mb-0">Observación contiene</label>
                    <input className="form-control form-control-sm" value={filtros.observacion}
                      onChange={e => setFiltro('observacion', e.target.value)} />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Nº comprobante desde / hasta</label>
                    <div className="input-group input-group-sm">
                      <input type="number" className="form-control" value={filtros.num_min}
                        onChange={e => setFiltro('num_min', e.target.value)} />
                      <input type="number" className="form-control" value={filtros.num_max}
                        onChange={e => setFiltro('num_max', e.target.value)} />
                    </div>
                  </div>
                </div>
                <div className="row g-2">
                  <div className="col-md-4">
                    <label className="form-label small mb-0">Débitos desde / hasta</label>
                    <div className="input-group input-group-sm">
                      <input type="number" step="0.01" className="form-control" value={filtros.deb_min}
                        onChange={e => setFiltro('deb_min', e.target.value)} />
                      <input type="number" step="0.01" className="form-control" value={filtros.deb_max}
                        onChange={e => setFiltro('deb_max', e.target.value)} />
                    </div>
                  </div>
                  <div className="col-md-4">
                    <label className="form-label small mb-0">Créditos desde / hasta</label>
                    <div className="input-group input-group-sm">
                      <input type="number" step="0.01" className="form-control" value={filtros.cre_min}
                        onChange={e => setFiltro('cre_min', e.target.value)} />
                      <input type="number" step="0.01" className="form-control" value={filtros.cre_max}
                        onChange={e => setFiltro('cre_max', e.target.value)} />
                    </div>
                  </div>
                </div>
              </>
            )}

            {tabla === 'plantillas' && (
              <div className="row g-2">
                <div className="col-md-3">
                  <label className="form-label small mb-0">Cedula contiene</label>
                  <input className="form-control form-control-sm" value={filtros.cod_plantilla}
                    onChange={e => setFiltro('cod_plantilla', e.target.value)} />
                </div>
                <div className="col-md-3">
                  <label className="form-label small mb-0">Nombre contiene</label>
                  <input className="form-control form-control-sm" value={filtros.nombre}
                    onChange={e => setFiltro('nombre', e.target.value)} />
                </div>
                <div className="col-md-3">
                  <label className="form-label small mb-0">Descripción contiene</label>
                  <input className="form-control form-control-sm" value={filtros.descripcion}
                    onChange={e => setFiltro('descripcion', e.target.value)} />
                </div>
                <div className="col-md-3">
                  <label className="form-label small mb-0">Comprobante</label>
                  <MultiSelect options={opciones.comprobantes} value={filtros.comprobante}
                    onChange={v => setFiltro('comprobante', v)}
                    getKey={c => c.codigo} getLabel={c => `${c.codigo} - ${c.descripcion}`} />
                </div>
              </div>
            )}

            {tabla === 'det_plantillas' && (
              <>
                <div className="row g-2 mb-2">
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Plantilla</label>
                    <MultiSelect options={opciones.plantillas} value={filtros.plantilla}
                      onChange={v => setFiltro('plantilla', v)}
                      getKey={p => p.cod_plantilla} getLabel={p => `${p.cod_plantilla} - ${p.nombre}`} />
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Ítem</label>
                    <input type="number" className="form-control form-control-sm" value={filtros.item}
                      onChange={e => setFiltro('item', e.target.value)} />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Cuenta</label>
                    <MultiSelect options={opciones.cuentas} value={filtros.cuenta}
                      onChange={v => setFiltro('cuenta', v)}
                      getKey={c => c.codigo} getLabel={c => `${c.codigo} - ${c.descripcion}`} />
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Tipo mov.</label>
                    <select className="form-select form-select-sm" value={filtros.tipo_mov}
                      onChange={e => setFiltro('tipo_mov', e.target.value)}>
                      <option value="">Todos</option>
                      <option value="D">D (débito)</option>
                      <option value="C">C (crédito)</option>
                    </select>
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Cedula</label>
                    <MultiSelect options={opciones.terceros} value={filtros.cedula}
                      onChange={v => setFiltro('cedula', v)}
                      getKey={c => c.cedula} getLabel={c => `${c.cedula} - ${c.nombre_completo}`} />
                  </div>
                </div>
                <div className="row g-2 mb-2">
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Centro de costo</label>
                    <MultiSelect options={opciones.centros} value={filtros.centro_costo}
                      onChange={v => setFiltro('centro_costo', v)}
                      getKey={c => c.codigo} getLabel={c => `${c.codigo} - ${c.descripcion}`} />
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Doc. ref. contiene</label>
                    <input className="form-control form-control-sm" value={filtros.doc_ref}
                      onChange={e => setFiltro('doc_ref', e.target.value)} />
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Doc. soporte contiene</label>
                    <input className="form-control form-control-sm" value={filtros.doc_soporte}
                      onChange={e => setFiltro('doc_soporte', e.target.value)} />
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Valor contiene</label>
                    <input className="form-control form-control-sm" value={filtros.valor}
                      onChange={e => setFiltro('valor', e.target.value)} />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Base contiene</label>
                    <input className="form-control form-control-sm" value={filtros.base}
                      onChange={e => setFiltro('base', e.target.value)} />
                  </div>
                </div>
                <div className="row g-2">
                  <div className="col-md-6">
                    <label className="form-label small mb-0">Observación contiene</label>
                    <input className="form-control form-control-sm" value={filtros.observacion}
                      onChange={e => setFiltro('observacion', e.target.value)} />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small mb-0">Comentarios contiene</label>
                    <input className="form-control form-control-sm" value={filtros.comentarios}
                      onChange={e => setFiltro('comentarios', e.target.value)} />
                  </div>
                </div>
              </>
            )}

            {tabla === 'terceros' && (
              <>
                <div className="row g-2 mb-2">
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Cédula contiene</label>
                    <input className="form-control form-control-sm" value={filtros.cedula}
                      onChange={e => setFiltro('cedula', e.target.value)} />
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Tipo persona</label>
                    <select className="form-select form-select-sm" value={filtros.tipo_persona}
                      onChange={e => setFiltro('tipo_persona', e.target.value)}>
                      <option value="">Todos</option>
                      <option value="N">Natural</option>
                      <option value="J">Jurídica</option>
                    </select>
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Nombre1</label>
                    <input className="form-control form-control-sm" value={filtros.nombre1}
                      onChange={e => setFiltro('nombre1', e.target.value)} />
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Nombre2</label>
                    <input className="form-control form-control-sm" value={filtros.nombre2}
                      onChange={e => setFiltro('nombre2', e.target.value)} />
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Apellido1</label>
                    <input className="form-control form-control-sm" value={filtros.apellido1}
                      onChange={e => setFiltro('apellido1', e.target.value)} />
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Apellido2</label>
                    <input className="form-control form-control-sm" value={filtros.apellido2}
                      onChange={e => setFiltro('apellido2', e.target.value)} />
                  </div>
                </div>
                <div className="row g-2 mb-2">
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Razón social contiene</label>
                    <input className="form-control form-control-sm" value={filtros.razon_social}
                      onChange={e => setFiltro('razon_social', e.target.value)} />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Dirección contiene</label>
                    <input className="form-control form-control-sm" value={filtros.direccion}
                      onChange={e => setFiltro('direccion', e.target.value)} />
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Barrio contiene</label>
                    <input className="form-control form-control-sm" value={filtros.barrio}
                      onChange={e => setFiltro('barrio', e.target.value)} />
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Sexo</label>
                    <select className="form-select form-select-sm" value={filtros.sexo}
                      onChange={e => setFiltro('sexo', e.target.value)}>
                      <option value="">Todos</option>
                      <option value="M">Masculino</option>
                      <option value="F">Femenino</option>
                    </select>
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Correo contiene</label>
                    <input className="form-control form-control-sm" value={filtros.email}
                      onChange={e => setFiltro('email', e.target.value)} />
                  </div>
                </div>
                <div className="row g-2">
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Teléfono contiene</label>
                    <input className="form-control form-control-sm" value={filtros.telefono1}
                      onChange={e => setFiltro('telefono1', e.target.value)} />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Celular contiene</label>
                    <input className="form-control form-control-sm" value={filtros.celular}
                      onChange={e => setFiltro('celular', e.target.value)} />
                  </div>
                </div>
              </>
            )}

            {tabla === 'membresia' && (
              <>
                <div className="row g-2 mb-2">
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Cédula contiene</label>
                    <input className="form-control form-control-sm" value={filtros.cedula}
                      onChange={e => setFiltro('cedula', e.target.value)} />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Nombre contiene</label>
                    <input className="form-control form-control-sm" value={filtros.nombre}
                      onChange={e => setFiltro('nombre', e.target.value)} />
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Estado membresía</label>
                    <select className="form-select form-select-sm" value={filtros.estado}
                      onChange={e => setFiltro('estado', e.target.value)}>
                      <option value="">Todos</option>
                      {opciones.estados.map(e => (
                        <option key={e.estado} value={e.estado}>{e.estado} - {e.descripcion}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small mb-0">Congregación</label>
                    <select className="form-select form-select-sm" value={filtros.congregacion}
                      onChange={e => setFiltro('congregacion', e.target.value)}>
                      <option value="">Todas</option>
                      {opciones.congregaciones.map(c => (
                        <option key={c.codigo} value={c.codigo}>{c.codigo} - {c.nombre}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Estado civil</label>
                    <select className="form-select form-select-sm" value={filtros.estado_civil}
                      onChange={e => setFiltro('estado_civil', e.target.value)}>
                      <option value="">Todos</option>
                      <option value="1">Soltero</option>
                      <option value="2">Casado</option>
                      <option value="3">Divorciado</option>
                      <option value="4">Separado</option>
                      <option value="5">Viudo</option>
                      <option value="6">Unión Libre</option>
                    </select>
                  </div>
                </div>
                <div className="row g-2">
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Bautizado</label>
                    <select className="form-select form-select-sm" value={filtros.sw_bautizado}
                      onChange={e => setFiltro('sw_bautizado', e.target.value)}>
                      <option value="">Todos</option>
                      <option value="true">Sí</option>
                      <option value="false">No</option>
                    </select>
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small mb-0">Promesado</label>
                    <select className="form-select form-select-sm" value={filtros.sw_promesado}
                      onChange={e => setFiltro('sw_promesado', e.target.value)}>
                      <option value="">Todos</option>
                      <option value="true">Sí</option>
                      <option value="false">No</option>
                    </select>
                  </div>
                </div>
              </>
            )}

            <div className="mt-3">
              <button className="btn btn-success btn-sm" onClick={() => buscar()} disabled={cargando}>
                {cargando
                  ? <><span className="spinner-border spinner-border-sm me-2"></span>Buscando...</>
                  : <><i className="bi bi-search me-2"></i>Buscar</>}
              </button>
            </div>
          </div>
        </div>

        {/* Paso 3: vista previa */}
        {preview && (
          <div className="card border-0 shadow-sm mb-3">
            <div className="card-body">
              <div className="text-muted small fw-semibold mb-2">3. Confirme el grupo de registros</div>

              {preview.total === 0 ? (
                <div className="alert alert-secondary mb-0">
                  <i className="bi bi-info-circle me-2"></i>Ningún registro coincide con los filtros.
                </div>
              ) : (
                <>
                  <div className="d-flex align-items-center gap-3 mb-2 flex-wrap">
                    <span className="badge bg-primary fs-6">{preview.total} registro(s)</span>
                    <span className="text-muted small">
                      {preview.total === 0
                        ? 'Sin registros'
                        : `Mostrando ${((preview.pagina - 1) * preview.tamano) + 1}–${Math.min(preview.pagina * preview.tamano, preview.total)} de ${preview.total}`}
                    </span>
                  </div>
                  <div className="table-responsive mb-2" style={{ maxHeight: 480, overflow: 'auto' }}>
                    <table className="table table-sm table-hover align-middle mb-0">
                      <thead className="table-light sticky-top">
                        <tr>
                          {preview.columnas.map(c => <th key={c.key} className="small text-nowrap">{c.label}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {preview.muestra.map((fila, i) => (
                          <tr key={i}>
                            {preview.columnas.map(c => {
                              const texto = cellValor(c, fila);
                              // La observación es el dato clave para decidir: se
                              // muestra completa (varias líneas) en lugar de cortarla.
                              if (c.key === 'observacion') {
                                return (
                                  <td key={c.key} className="small" title={texto}
                                    style={{ minWidth: 240, maxWidth: 380, whiteSpace: 'normal', wordBreak: 'break-word', verticalAlign: 'top' }}>
                                    {texto}
                                  </td>
                                );
                              }
                              return (
                                <td key={c.key} className="small text-nowrap" style={{ maxWidth: 220 }}>
                                  <span className="d-inline-block text-truncate" style={{ maxWidth: 210 }} title={texto}>
                                    {texto}
                                  </span>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                    <div className="d-flex align-items-center gap-2">
                      <span className="text-muted small">Filas por página</span>
                      <select className="form-select form-select-sm" style={{ width: 'auto' }}
                        value={preview.tamano} disabled={cargando}
                        onChange={e => cambiarTamano(Number(e.target.value))}>
                        {[50, 100, 200, 500].map(n => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </div>
                    <nav aria-label="Paginación de la vista previa">
                      <ul className="pagination pagination-sm mb-0">
                        <li className={`page-item ${preview.pagina <= 1 || cargando ? 'disabled' : ''}`}>
                          <button type="button" className="page-link" title="Primera"
                            onClick={() => irPagina(1)}>&laquo;</button>
                        </li>
                        <li className={`page-item ${preview.pagina <= 1 || cargando ? 'disabled' : ''}`}>
                          <button type="button" className="page-link"
                            onClick={() => irPagina(preview.pagina - 1)}>Anterior</button>
                        </li>
                        <li className="page-item disabled">
                          <span className="page-link">Página {preview.pagina} de {preview.total_paginas}</span>
                        </li>
                        <li className={`page-item ${preview.pagina >= preview.total_paginas || cargando ? 'disabled' : ''}`}>
                          <button type="button" className="page-link"
                            onClick={() => irPagina(preview.pagina + 1)}>Siguiente</button>
                        </li>
                        <li className={`page-item ${preview.pagina >= preview.total_paginas || cargando ? 'disabled' : ''}`}>
                          <button type="button" className="page-link" title="Última"
                            onClick={() => irPagina(preview.total_paginas)}>&raquo;</button>
                        </li>
                      </ul>
                    </nav>
                  </div>

                  <div className="d-flex flex-wrap gap-2">
                    <button type="button"
                      className={`btn btn-sm ${accion === 'modificar' ? 'btn-success' : 'btn-outline-success'}`}
                      onClick={() => { setAccion('modificar'); setConfirmDelete(''); }}>
                      <i className="bi bi-pencil-square me-1"></i>
                      Confirmo que quiero modificar estos <strong>{preview.total}</strong> registro(s).
                    </button>
                    <button type="button"
                      className={`btn btn-sm ${accion === 'eliminar' ? 'btn-danger' : 'btn-outline-danger'}`}
                      onClick={() => { setAccion('eliminar'); setCampo(''); setValor(''); setConfirmText(''); }}>
                      <i className="bi bi-trash-fill me-1"></i>
                      Confirmo que quiero <strong>ELIMINAR</strong> estos <strong>{preview.total}</strong> registro(s) con borrado duro.
                    </button>
                    <button type="button" className="btn btn-outline-secondary btn-sm"
                      onClick={cancelarSeleccion}>
                      <i className="bi bi-x-lg me-1"></i>Cancelar
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Paso 4: modificación */}
        {preview && preview.total > 0 && accion === 'modificar' && (
          <div className="card border-0 shadow-sm mb-3 border-start border-4 border-warning">
            <div className="card-body">
              <div className="text-muted small fw-semibold mb-2">4. Elija el campo y el nuevo valor</div>
              <div className="row g-2 align-items-end">
                <div className="col-12 col-md-3">
                  <label className="form-label small mb-0">Campo a modificar</label>
                  <select className="form-select form-select-sm" value={campo}
                    onChange={e => { setCampo(e.target.value); setValor(''); }}>
                    <option value="">— Seleccione —</option>
                    {preview.campos_editables.map(c => (
                      <option key={c.campo} value={c.campo}>{c.label}</option>
                    ))}
                  </select>
                </div>
                <div className="col-12 col-md-4">
                  <label className="form-label small mb-0">Nuevo valor</label>
                  {!campoDef && <input className="form-control form-control-sm" disabled placeholder="Elija un campo" />}

                  {campoDef?.tipo === 'texto' && (
                    <input className="form-control form-control-sm" value={valor}
                      maxLength={campoDef.max} onChange={e => setValor(e.target.value)} />
                  )}
                  {campoDef?.tipo === 'numero' && (
                    <input type="number" step="0.01" className="form-control form-control-sm" value={valor}
                      onChange={e => setValor(e.target.value)} />
                  )}
                  {campoDef?.tipo === 'fecha' && (
                    <input type="date" className="form-control form-control-sm" value={valor}
                      onChange={e => setValor(e.target.value)} />
                  )}
                  {campoDef?.tipo === 'select_tipo_mov' && (
                    <select className="form-select form-select-sm" value={valor}
                      onChange={e => setValor(e.target.value)}>
                      <option value="">— Seleccione —</option>
                      <option value="D">D (débito)</option>
                      <option value="C">C (crédito)</option>
                    </select>
                  )}
                  {campoDef?.tipo === 'select_cuenta' && (
                    <select className="form-select form-select-sm" value={valor}
                      onChange={e => setValor(e.target.value)}>
                      <option value="">— Seleccione —</option>
                      {opciones.cuentas.filter(c => c.es_detalle && c.is_active).map(c => (
                        <option key={c.codigo} value={c.codigo}>{c.codigo} - {c.descripcion}</option>
                      ))}
                    </select>
                  )}
                  {campoDef?.tipo === 'select_centro' && (
                    <select className="form-select form-select-sm" value={valor}
                      onChange={e => setValor(e.target.value)}>
                      <option value="">— Seleccione —</option>
                      {opciones.centros.map(c => (
                        <option key={c.codigo} value={c.codigo}>{c.codigo} - {c.descripcion}</option>
                      ))}
                    </select>
                  )}
                  {campoDef?.tipo === 'select_comprobante' && (
                    <select className="form-select form-select-sm" value={valor}
                      onChange={e => setValor(e.target.value)}>
                      <option value="">— Seleccione —</option>
                      {opciones.comprobantes.map(c => (
                        <option key={c.codigo} value={c.codigo}>{c.codigo} - {c.descripcion}</option>
                      ))}
                    </select>
                  )}
                  {campoDef?.tipo === 'select_cedula' && (
                    <>
                      <input className="form-control form-control-sm" list="cedulas-datalist" value={valor}
                        onChange={e => setValor(e.target.value)} placeholder="Código" />
                      <datalist id="cedulas-datalist">
                        {opciones.terceros.map(t => (
                          <option key={t.cedula} value={t.cedula}>{t.nombre_completo}</option>
                        ))}
                      </datalist>
                    </>
                  )}
                  {campoDef?.tipo === 'booleano' && (
                    <select className="form-select form-select-sm" value={valor}
                      onChange={e => setValor(e.target.value)}>
                      <option value="">— Seleccione —</option>
                      <option value="true">Sí</option>
                      <option value="false">No</option>
                    </select>
                  )}
                  {campoDef?.tipo === 'select_tipo_persona' && (
                    <select className="form-select form-select-sm" value={valor}
                      onChange={e => setValor(e.target.value)}>
                      <option value="">— Seleccione —</option>
                      <option value="N">Natural</option>
                      <option value="J">Jurídica</option>
                    </select>
                  )}
                  {campoDef?.tipo === 'select_sexo' && (
                    <select className="form-select form-select-sm" value={valor}
                      onChange={e => setValor(e.target.value)}>
                      <option value="">— Seleccione —</option>
                      <option value="M">Masculino</option>
                      <option value="F">Femenino</option>
                    </select>
                  )}
                  {campoDef?.tipo === 'select_estado_civil' && (
                    <select className="form-select form-select-sm" value={valor}
                      onChange={e => setValor(e.target.value)}>
                      <option value="">— Seleccione —</option>
                      <option value="1">Soltero</option>
                      <option value="2">Casado</option>
                      <option value="3">Divorciado</option>
                      <option value="4">Separado</option>
                      <option value="5">Viudo</option>
                      <option value="6">Unión Libre</option>
                    </select>
                  )}
                  {campoDef?.tipo === 'select_tipo_matrimonio' && (
                    <select className="form-select form-select-sm" value={valor}
                      onChange={e => setValor(e.target.value)}>
                      <option value="">— Seleccione —</option>
                      <option value="C">Civil</option>
                      <option value="J">Juzgado</option>
                      <option value="R">Religioso</option>
                      <option value="A">Alcaldía</option>
                      <option value="B">Civil-Religioso</option>
                    </select>
                  )}
                  {campoDef?.tipo === 'select_estado_membresia' && (
                    <select className="form-select form-select-sm" value={valor}
                      onChange={e => setValor(e.target.value)}>
                      <option value="">— Seleccione —</option>
                      {opciones.estados.map(e => (
                        <option key={e.estado} value={e.estado}>{e.estado} - {e.descripcion}</option>
                      ))}
                    </select>
                  )}
                  {campoDef?.tipo === 'select_congregacion' && (
                    <select className="form-select form-select-sm" value={valor}
                      onChange={e => setValor(e.target.value)}>
                      <option value="">— Seleccione —</option>
                      {opciones.congregaciones.map(c => (
                        <option key={c.codigo} value={c.codigo}>{c.codigo} - {c.nombre}</option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="col-6 col-md-2">
                  <label className="form-label small mb-0">
                    Confirmar <code>CONFIRMAR</code>
                  </label>
                  <input className="form-control form-control-sm" value={confirmText}
                    onChange={e => setConfirmText(e.target.value)} placeholder="CONFIRMAR" />
                </div>
                <div className="col-6 col-md-3">
                  <button className="btn btn-danger btn-sm w-100" onClick={aplicar} disabled={!puedeAplicar}>
                    {aplicando
                      ? <><span className="spinner-border spinner-border-sm me-1"></span>Aplicando...</>
                      : <><i className="bi bi-check2-circle me-1"></i>Aplicar a {preview.total} registro(s)</>}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Paso 4: eliminación con borrado duro */}
        {preview && preview.total > 0 && accion === 'eliminar' && (
          <div className="card border-0 shadow-sm mb-3 border-start border-4 border-danger">
            <div className="card-body">
              <div className="text-muted small fw-semibold mb-2">4. Confirme el borrado duro</div>
              <div className="alert alert-danger border-0 py-2 mb-2 small">
                <i className="bi bi-exclamation-octagon me-2"></i>
                Se eliminarán <strong>definitivamente {preview.total} registro(s)</strong> de la tabla
                <strong> {TABLAS.find(t => t.id === tabla)?.label || tabla}</strong>. Esta acción no se puede deshacer.
                Si algún registro tiene dependientes, también se eliminarán en cascada.
              </div>
              <div className="row g-2 align-items-end">
                <div className="col-12 col-md-5">
                  <label className="form-label small mb-0">
                    Para confirmar, escriba <code className="text-danger">ELIMINAR</code>
                  </label>
                  <input className="form-control form-control-sm" value={confirmDelete}
                    onChange={e => setConfirmDelete(e.target.value)} placeholder="ELIMINAR"
                    disabled={eliminando}
                    onKeyDown={e => { if (e.key === 'Enter') eliminar(); }} />
                </div>
                <div className="col-12 col-md-4">
                  <button className="btn btn-danger btn-sm w-100" onClick={eliminar} disabled={!puedeEliminar}>
                    {eliminando
                      ? <><span className="spinner-border spinner-border-sm me-1"></span>Eliminando...</>
                      : <><i className="bi bi-trash-fill me-1"></i>Aplicar Borrado Duro</>}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Modal Borrado Duro */}
      {bd.open && (
        <div className="modal d-block" style={{ background: 'rgba(0,0,0,0.6)' }}>
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content shadow border-danger">
              <div className="modal-header bg-danger text-white">
                <h5 className="modal-title">
                  <i className="bi bi-trash-fill me-2"></i>Borrado Duro
                </h5>
                <button type="button" className="btn-close btn-close-white"
                  onClick={() => setBd({ open: false, loading: false, preview: null, confirm: '', ejecutando: false, result: null })}></button>
              </div>
              <div className="modal-body">
                <div className="alert alert-danger border-0 mb-3">
                  <i className="bi bi-exclamation-octagon me-2"></i>
                  <strong>Acción irreversible.</strong> Se eliminarán físicamente de la base de datos
                  los registros que tienen borrado suave (eliminados) en todas las tablas
                  (movicont, plantillas, terceros, centros de costo, comprobantes, etc.).
                </div>

                {bd.loading ? (
                  <div className="text-center py-3">
                    <span className="spinner-border spinner-border-sm me-2"></span>Consultando...
                  </div>
                ) : bd.result ? (
                  <div className="mb-2">
                    <div className="row g-2 mb-3">
                      <div className="col-md-6">
                        <div className="border rounded p-3 text-center bg-success-subtle">
                          <div className="fs-3 fw-bold text-success">{bd.result.total_eliminados}</div>
                          <div className="small text-muted">Registros eliminados definitivamente</div>
                        </div>
                      </div>
                      <div className="col-md-6">
                        <div className="border rounded p-3 text-center bg-warning-subtle">
                          <div className="fs-3 fw-bold text-warning">{bd.result.total_protegidos}</div>
                          <div className="small text-muted">Registros protegidos (en uso)</div>
                        </div>
                      </div>
                    </div>
                    <div className="table-responsive" style={{ maxHeight: 240, overflow: 'auto' }}>
                      <table className="table table-sm table-hover align-middle mb-0">
                        <thead className="table-light sticky-top">
                          <tr>
                            <th>Tabla</th>
                            <th className="text-center">Eliminados</th>
                            <th className="text-center">Protegidos</th>
                          </tr>
                        </thead>
                        <tbody>
                          {bd.result.por_tabla.map(f => (
                            <tr key={f.tabla}>
                              <td className="small fw-semibold">{f.tabla}</td>
                              <td className="text-center small">{f.eliminados}</td>
                              <td className="text-center small">{f.protegidos}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <>
                    {!bd.preview || bd.preview.total === 0 ? (
                      <div className="alert alert-secondary mb-0">
                        <i className="bi bi-info-circle me-2"></i>
                        No hay registros con borrado suave. Nada que borrar.
                      </div>
                    ) : (
                      <>
                        <div className="mb-3">
                          <span className="badge bg-danger fs-6">{bd.preview.total} registro(s) con borrado suave</span>
                        </div>
                        <div className="table-responsive mb-3" style={{ maxHeight: 240, overflow: 'auto' }}>
                          <table className="table table-sm table-hover align-middle mb-0">
                            <thead className="table-light sticky-top">
                              <tr>
                                <th>Tabla</th>
                                <th className="text-center">Registros</th>
                              </tr>
                            </thead>
                            <tbody>
                              {bd.preview.por_tabla.map(t => (
                                <tr key={t.tabla}>
                                  <td className="small fw-semibold">{t.tabla}</td>
                                  <td className="text-center small">{t.cantidad}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <div className="row g-2 align-items-end">
                          <div className="col-md-7">
                            <label className="form-label small mb-0">
                              Para ejecutar, escriba <code className="text-danger">BORRAR</code>
                            </label>
                            <input className="form-control form-control-sm" value={bd.confirm}
                              onChange={e => setBd(b => ({ ...b, confirm: e.target.value }))}
                              placeholder="BORRAR" disabled={bd.ejecutando}
                              onKeyDown={e => { if (e.key === 'Enter') ejecutarBd(); }} />
                          </div>
                          <div className="col-md-5">
                            <button className="btn btn-danger w-100"
                              disabled={bd.ejecutando || bd.confirm.trim().toUpperCase() !== 'BORRAR'}
                              onClick={ejecutarBd}>
                              {bd.ejecutando
                                ? <><span className="spinner-border spinner-border-sm me-2"></span>Borrando...</>
                                : <><i className="bi bi-trash-fill me-2"></i>Ejecutar borrado duro</>}
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
              <div className="modal-footer">
                <button className="btn btn-secondary"
                  onClick={() => setBd({ open: false, loading: false, preview: null, confirm: '', ejecutando: false, result: null })}>
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </MainLayout>
  );
}
