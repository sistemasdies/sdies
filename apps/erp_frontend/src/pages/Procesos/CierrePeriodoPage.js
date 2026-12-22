import { useEffect, useMemo, useState } from 'react';
import MainLayout from '../../components/layout/MainLayout';
import TopBar from '../../components/layout/TopBar';
import PageHeader from '../../components/common/PageHeader';
import { getCuentas } from '../../api/cuentas';
import { getComprobantes } from '../../api/comprobantes';
import { getCentrosCosto } from '../../api/centrosCosto';
import { getTerceros } from '../../api/terceros';
import { generarCierrePeriodo, exportarCierrePeriodo } from '../../api/cierrePeriodo';
import { formatMoney } from '../../utils/formato';
import { usePerm } from '../../hooks/usePerm';
import toast from 'react-hot-toast';

const ANIO_ACTUAL = new Date().getFullYear();
const INICIAL = {
  fecha_desde: `${ANIO_ACTUAL}-01-01`,
  fecha_hasta: `${ANIO_ACTUAL}-12-31`,
  fecha_cierre: `${ANIO_ACTUAL}-12-31`,
  cuenta_cierre: '',
  cod_comprob: '',
  centro_cierre: '',
  tercero_cierre: '',
  observacion: `Cierre de Periodo ${ANIO_ACTUAL}`,
};

const csvTexto = (valor) => `"${String(valor ?? '').replace(/"/g, '""')}"`;

export default function CierrePeriodoPage() {
  const permisoProceso = usePerm('/procesos/cierre-periodo');
  const permisoAsientos = usePerm('/asientos');
  const puedeProcesar = permisoProceso.canAdd && permisoAsientos.canAdd;
  const [params, setParams] = useState(INICIAL);
  const [opciones, setOpciones] = useState({
    cuentas: [], comprobantes: [], centros: [], terceros: [],
  });
  const [catalogosListos, setCatalogosListos] = useState(false);
  const [propuesta, setPropuesta] = useState(null);
  const [resultado, setResultado] = useState(null);
  const [verificado, setVerificado] = useState(false);
  const [importado, setImportado] = useState(false);
  const [generando, setGenerando] = useState(false);
  const [verificando, setVerificando] = useState(false);
  const [importando, setImportando] = useState(false);

  useEffect(() => {
    Promise.all([
      getCuentas({ page_size: 10000, activas: 1, solo_detalle: 1 }),
      getComprobantes(),
      getCentrosCosto(),
      getTerceros({ page_size: 10000, is_active: true }),
    ]).then(([cuentas, comprobantes, centros, terceros]) => {
      setOpciones({
        cuentas: (cuentas.data.results || cuentas.data)
          .filter(c => c.es_detalle && c.is_active !== false),
        comprobantes: (comprobantes.data.results || comprobantes.data)
          .filter(c => c.activo !== false),
        centros: (centros.data.results || centros.data)
          .filter(c => c.is_active !== false),
        terceros: (terceros.data.results || terceros.data)
          .filter(t => t.is_active !== false),
      });
      setCatalogosListos(true);
    }).catch(() => toast.error('No se pudieron cargar todos los catálogos'));
  }, []);

  const anio = params.fecha_hasta?.slice(0, 4) || String(ANIO_ACTUAL);

  // Al cambiar el año del rango se proponen nuevamente los datos habituales.
  useEffect(() => {
    if (!catalogosListos || !/^\d{4}$/.test(anio)) return;
    const nn = anio.slice(-2);
    const cuentaSugerida = `3105${nn}`;
    const libroSugerido = opciones.comprobantes.find(
      c => c.codigo.toLowerCase() === `zcp${nn}`);
    setParams(p => ({
      ...p,
      fecha_cierre: `${anio}-12-31`,
      cuenta_cierre: opciones.cuentas.some(c => c.codigo === cuentaSugerida)
        ? cuentaSugerida : '',
      cod_comprob: libroSugerido?.codigo || '',
      observacion: `Cierre de Periodo ${anio}`,
    }));
    setPropuesta(null);
    setResultado(null);
    setVerificado(false);
    setImportado(false);
  }, [catalogosListos, anio, opciones.cuentas, opciones.comprobantes]);

  const limpiarSalida = () => {
    setPropuesta(null);
    setResultado(null);
    setVerificado(false);
    setImportado(false);
  };

  const cambiar = (campo, valor) => {
    setParams(p => ({ ...p, [campo]: valor }));
    limpiarSalida();
  };

  const cuentasCierre = useMemo(
    () => opciones.cuentas.filter(c => c.codigo.startsWith('3105')),
    [opciones.cuentas]);
  const tercerosCierre = useMemo(
    () => [...opciones.terceros].sort((a, b) =>
      (a.nombre_completo || '').localeCompare(b.nombre_completo || '', 'es', { sensitivity: 'base' })),
    [opciones.terceros]);
  const lineas = propuesta?.registros || [];
  const diferencia = Number(propuesta?.totales?.diferencia || 0);
  const cuadra = Boolean(propuesta) && Math.abs(diferencia) < 0.005;
  const ocupado = generando || verificando || importando;

  const validarParametros = () => {
    const faltantes = [
      ['fecha_desde', 'Fecha desde'], ['fecha_hasta', 'Fecha hasta'],
      ['fecha_cierre', 'Fecha de cierre'], ['cuenta_cierre', 'Cuenta receptora'],
      ['cod_comprob', 'Libro de cierre'], ['centro_cierre', 'Centro de costo'],
      ['tercero_cierre', 'Tercero de cierre'], ['observacion', 'Observación'],
    ].filter(([campo]) => !String(params[campo] || '').trim());
    if (faltantes.length) {
      toast.error(`Complete: ${faltantes.map(([, etiqueta]) => etiqueta).join(', ')}`);
      return false;
    }
    if (!opciones.terceros.some(t => t.cedula === params.tercero_cierre)) {
      toast.error('Seleccione un tercero de cierre de la lista');
      return false;
    }
    return true;
  };

  const generar = async () => {
    if (!validarParametros()) return;
    setGenerando(true);
    limpiarSalida();
    try {
      const r = await generarCierrePeriodo(params);
      setPropuesta(r.data);
      if (!r.data.registros.length) toast.error('No hay saldos para cerrar en el rango indicado');
      else toast.success(`${r.data.registros.length} línea(s) propuesta(s)`);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Error al generar la propuesta');
    } finally { setGenerando(false); }
  };

  const exportar = async (simular) => {
    if (!lineas.length) { toast.error('Primero genere la propuesta'); return; }
    if (!cuadra) { toast.error('La propuesta no cumple partida doble'); return; }
    if (!simular && !verificado) { toast.error('Verifique antes de importar'); return; }
    if (!simular && !window.confirm(
      `¿Importar el cierre ${params.cod_comprob} del ${params.fecha_cierre} a MoviCont?`)) return;

    if (simular) setVerificando(true); else setImportando(true);
    setResultado(null);
    try {
      const r = await exportarCierrePeriodo({ ...params, simular });
      setResultado(r.data);
      setPropuesta(p => ({ ...p, ...r.data, registros: r.data.registros || p.registros }));
      if (simular) {
        const ok = !r.data.errores.length;
        setVerificado(ok);
        if (ok) toast.success(`Verificación correcta: ${r.data.creados} línea(s) por crear`);
        else toast.error(`${r.data.errores.length} línea(s) con error`);
      } else {
        setImportado(true);
        setVerificado(false);
        toast.success(`Cierre importado: ${r.data.creados} línea(s) creada(s)`);
      }
    } catch (err) {
      const data = err.response?.data;
      setVerificado(false);
      if (data?.errores) {
        setResultado(data);
        setPropuesta(p => ({ ...p, ...data, registros: data.registros || p.registros }));
        toast.error(`${data.errores.length} línea(s) con error. No se importó nada.`);
      } else {
        toast.error(data?.detail || `Error al ${simular ? 'verificar' : 'importar'}`);
      }
    } finally {
      if (simular) setVerificando(false); else setImportando(false);
    }
  };

  const descargarCSV = () => {
    const encabezado = ['CodComprob', 'NumComprob', 'ItemComprob', 'Cuenta', 'DocRef',
      'Observacion', 'Cedula', 'CentroCosto', 'DocSoporte', 'VrDebitos', 'VrCreditos', 'Fecha'];
    const filas = lineas.map(l => [
      l.cod_comprob, l.num_comprob, l.item_comprob, l.cuenta,
      csvTexto(l.doc_ref), csvTexto(l.observacion), l.cedula || '', l.centro_costo || '',
      csvTexto(l.doc_soporte), l.vr_debitos, l.vr_creditos, l.fecha,
    ].join(','));
    const blob = new Blob(["\uFEFF" + [encabezado.join(','), ...filas].join('\r\n')],
      { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), {
      href: url, download: `cierre_periodo_${anio}.csv`,
    });
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <MainLayout>
      <TopBar title="Cierre de Periodo" />
      <div className="p-4">
        <PageHeader title="Cierre de Periodo"
          subtitle="Cancela las cuentas 4 y 5 por cuenta, centro de costo y tercero" />

        {!puedeProcesar && (
          <div className="alert alert-warning border-0">
            <i className="bi bi-lock me-2"></i>No tiene permisos para generar e importar el cierre.
          </div>
        )}

        <div className="card border-0 shadow-sm mb-3">
          <div className="card-body">
            <div className="row g-2 align-items-end">
              <div className="col-md-2">
                <label className="form-label small fw-semibold">Fecha desde</label>
                <input type="date" className="form-control form-control-sm" value={params.fecha_desde}
                  onChange={e => cambiar('fecha_desde', e.target.value)} />
              </div>
              <div className="col-md-2">
                <label className="form-label small fw-semibold">Fecha hasta</label>
                <input type="date" className="form-control form-control-sm" value={params.fecha_hasta}
                  onChange={e => cambiar('fecha_hasta', e.target.value)} />
              </div>
              <div className="col-md-2">
                <label className="form-label small fw-semibold">Fecha de cierre</label>
                <input type="date" className="form-control form-control-sm" value={params.fecha_cierre}
                  onChange={e => cambiar('fecha_cierre', e.target.value)} />
              </div>
              <div className="col-md-3">
                <label className="form-label small fw-semibold">Libro de cierre</label>
                <select className="form-select form-select-sm" value={params.cod_comprob}
                  onChange={e => cambiar('cod_comprob', e.target.value)}>
                  <option value="">Seleccione...</option>
                  {opciones.comprobantes.map(c => (
                    <option key={c.codigo} value={c.codigo}>{c.codigo} — {c.descripcion}</option>
                  ))}
                </select>
              </div>
              <div className="col-md-3">
                <label className="form-label small fw-semibold">Cuenta receptora</label>
                <select className="form-select form-select-sm" value={params.cuenta_cierre}
                  onChange={e => cambiar('cuenta_cierre', e.target.value)}>
                  <option value="">Seleccione 3105 + año...</option>
                  {cuentasCierre.map(c => (
                    <option key={c.codigo} value={c.codigo}>{c.codigo} — {c.descripcion}</option>
                  ))}
                </select>
              </div>
              <div className="col-md-3">
                <label className="form-label small fw-semibold">Centro de costo receptor</label>
                <select className="form-select form-select-sm" value={params.centro_cierre}
                  onChange={e => cambiar('centro_cierre', e.target.value)}>
                  <option value="">Seleccione...</option>
                  {opciones.centros.map(c => (
                    <option key={c.codigo} value={c.codigo}>{c.codigo} — {c.descripcion}</option>
                  ))}
                </select>
              </div>
              <div className="col-md-4">
                <label className="form-label small fw-semibold">Tercero de cierre</label>
                <input className="form-control form-control-sm" list="terceros-cierre"
                  value={params.tercero_cierre} autoComplete="off"
                  placeholder="Escriba cédula o nombre para buscar..."
                  onChange={e => cambiar('tercero_cierre', e.target.value)} />
                <datalist id="terceros-cierre">
                  {tercerosCierre.map(t => (
                    <option key={t.cedula} value={t.cedula}>{t.nombre_completo}</option>
                  ))}
                </datalist>
              </div>
              <div className="col-md-5">
                <label className="form-label small fw-semibold">Observación para MoviCont</label>
                <input className="form-control form-control-sm" maxLength={200}
                  value={params.observacion} onChange={e => cambiar('observacion', e.target.value)} />
              </div>
            </div>
            <div className="d-flex justify-content-end mt-3">
              <button className="btn btn-primary" onClick={generar}
                disabled={!puedeProcesar || ocupado || !catalogosListos}>
                {generando
                  ? <><span className="spinner-border spinner-border-sm me-1"></span>Generando...</>
                  : <><i className="bi bi-calculator me-1"></i>Generar propuesta</>}
              </button>
            </div>
          </div>
        </div>

        {propuesta && (
          <div className="card border-0 shadow-sm">
            <div className="card-body">
              <div className={`alert ${cuadra ? 'alert-success' : 'alert-danger'} border-0`}>
                <i className={`bi ${cuadra ? 'bi-check2-circle' : 'bi-x-octagon'} me-2`}></i>
                {lineas.length} línea(s) · {propuesta.lineas_cancelacion} cancelación(es) ·
                {' '}Comprobante {params.cod_comprob}-{propuesta.num_comprob} ·
                {' '}Diferencia {formatMoney(diferencia)}
              </div>

              {propuesta.advertencias?.length > 0 && (
                <div className="alert alert-warning border-0">
                  {propuesta.advertencias.map((a, i) => <div key={i}><i className="bi bi-exclamation-triangle me-2"></i>{a}</div>)}
                </div>
              )}

              <div className="table-responsive" style={{ maxHeight: '55vh' }}>
                <table className="table table-sm table-bordered mb-0 align-middle">
                  <thead className="table-dark sticky-top">
                    <tr>
                      <th>Comprob</th><th>Núm</th><th>Item</th><th>Cuenta</th><th>DocRef</th>
                      <th>Observación</th><th>Cédula</th><th>C. Costo</th><th>DocSoporte</th>
                      <th className="text-end">Débito</th><th className="text-end">Crédito</th><th>Fecha</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lineas.map((l, i) => (
                      <tr key={`${l.item_comprob}-${i}`}
                        className={l.cuenta === params.cuenta_cierre ? 'table-success' : ''}>
                        <td className="small"><code>{l.cod_comprob}</code></td>
                        <td className="small text-end">{l.num_comprob}</td>
                        <td className="small text-end">{l.item_comprob}</td>
                        <td className="small"><code>{l.cuenta}</code></td>
                        <td className="small">{l.doc_ref}</td>
                        <td className="small">{l.observacion}</td>
                        <td className="small">{l.cedula}</td>
                        <td className="small"><code>{l.centro_costo}</code></td>
                        <td className="small">{l.doc_soporte}</td>
                        <td className="small text-end">{Number(l.vr_debitos) ? formatMoney(l.vr_debitos) : ''}</td>
                        <td className="small text-end">{Number(l.vr_creditos) ? formatMoney(l.vr_creditos) : ''}</td>
                        <td className="small">{l.fecha}</td>
                      </tr>
                    ))}
                  </tbody>
                  {lineas.length > 0 && (
                    <tfoot>
                      <tr className="table-light fw-semibold">
                        <td colSpan={9}>Totales</td>
                        <td className="text-end">{formatMoney(propuesta.totales.debitos)}</td>
                        <td className="text-end">{formatMoney(propuesta.totales.creditos)}</td>
                        <td></td>
                      </tr>
                      <tr className={cuadra ? 'table-success' : 'table-danger'}>
                        <td colSpan={9}>Diferencia</td>
                        <td colSpan={3} className="text-end fw-bold">{formatMoney(diferencia)}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>

              {resultado && (
                <div className="mt-3">
                  <div className="d-flex flex-wrap gap-2 mb-2">
                    <span className="badge bg-success">{resultado.simulado ? 'Por crear' : 'Creados'}: {resultado.creados}</span>
                    <span className="badge bg-secondary">Omitidos: {resultado.omitidos}</span>
                    <span className={`badge ${resultado.errores.length ? 'bg-danger' : 'bg-success'}`}>
                      Errores: {resultado.errores.length}
                    </span>
                  </div>
                  {resultado.errores.length > 0 ? (
                    <div className="alert alert-danger border-0 mb-0">
                      <div className="fw-semibold mb-2">Corrija los errores y vuelva a generar la propuesta. No se importó nada.</div>
                      <div className="table-responsive">
                        <table className="table table-sm bg-white mb-0">
                          <thead><tr><th>Fila</th><th>Comprob</th><th>Núm</th><th>Item</th><th>Cuenta</th><th>Motivo</th></tr></thead>
                          <tbody>
                            {resultado.errores.map((e, i) => {
                              const l = lineas[(Number(e.fila) || 0) - 1] || {};
                              return <tr key={i}>
                                <td>{e.fila}</td><td><code>{l.cod_comprob || e.referencia}</code></td>
                                <td>{l.num_comprob ?? ''}</td><td>{l.item_comprob ?? ''}</td>
                                <td><code>{l.cuenta || ''}</code></td><td className="text-danger">{e.error}</td>
                              </tr>;
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : verificado ? (
                    <div className="alert alert-success border-0 mb-0">
                      <i className="bi bi-shield-check me-2"></i>Verificación correcta. Ya puede importar a MoviCont.
                    </div>
                  ) : importado ? (
                    <div className="alert alert-success border-0 mb-0">
                      <i className="bi bi-check2-circle me-2"></i>Cierre importado correctamente en el comprobante {params.cod_comprob}-{resultado.num_comprob}.
                    </div>
                  ) : null}
                </div>
              )}

              <div className="d-flex flex-wrap gap-2 mt-3 justify-content-end">
                <button className="btn btn-outline-primary" onClick={descargarCSV} disabled={!lineas.length}>
                  <i className="bi bi-download me-1"></i>Descargar CSV
                </button>
                <button className="btn btn-outline-success" onClick={() => exportar(true)}
                  disabled={!puedeProcesar || ocupado || !lineas.length || !cuadra || importado}>
                  {verificando
                    ? <><span className="spinner-border spinner-border-sm me-1"></span>Verificando...</>
                    : <><i className="bi bi-shield-check me-1"></i>Verificar</>}
                </button>
                <button className="btn btn-success px-4" onClick={() => exportar(false)}
                  disabled={!puedeProcesar || ocupado || !verificado || !lineas.length || !cuadra || importado}
                  title={verificado ? '' : 'Verifique la propuesta antes de importar'}>
                  {importando
                    ? <><span className="spinner-border spinner-border-sm me-1"></span>Importando...</>
                    : <><i className="bi bi-upload me-1"></i>Importar a MoviCont</>}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </MainLayout>
  );
}
