import { useCallback, useEffect, useState } from 'react';
import MainLayout from '../../components/layout/MainLayout';
import TopBar from '../../components/layout/TopBar';
import Spinner from '../../components/common/Spinner';
import MultiSelect from '../../components/common/MultiSelect';
import { getLibroDiario } from '../../api/libroDiario';
import { getComprobantes } from '../../api/comprobantes';
import { getCentrosCosto } from '../../api/centrosCosto';
import { getDatosGenerales } from '../../api/datosGenerales';
import { formatDate } from '../../utils/formato';
import { usePreferencias } from '../../hooks/usePreferencias';
import toast from 'react-hot-toast';

// Monto con separador de miles y 2 decimales, sin símbolo de moneda
const formatNum = (v) =>
  new Intl.NumberFormat('es-CO', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(Number(v) || 0);

// Cero se deja en blanco
const celdaNum = (v) => (Number(v) ? formatNum(v) : '');

// Si "fecha desde" es el día 1 de un mes, "fecha hasta" pasa al último día de ese mes.
const ultimoDiaDelMes = (isoFecha) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoFecha || '');
  if (!m || Number(m[3]) !== 1) return null;
  const y = Number(m[1]), mes = Number(m[2]);
  const ultimo = new Date(y, mes, 0).getDate();
  return `${m[1]}-${m[2]}-${String(ultimo).padStart(2, '0')}`;
};

const hoy = new Date();
const FLT = {
  fecha_desde: `${hoy.getFullYear()}-01-01`,
  fecha_hasta: hoy.toISOString().slice(0, 10),
  comprobante: [],
  centro_costo: [],
  con_saldo_anterior: false,
};
const ORDEN_DEFECTO = { campo: 'fecha', dir: 'asc' };

export default function LibroDiarioPage() {
  const { data: prefs, guardar: guardarPrefs, estaListo: prefsListo } = usePreferencias();
  const [filtros, setFiltros] = useState(FLT);
  const [orden, setOrden] = useState(ORDEN_DEFECTO);
  const [opciones, setOpciones] = useState({ comprobantes: [], centros: [] });
  const [org, setOrg] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [hidratado, setHidratado] = useState(false);

  useEffect(() => {
    getComprobantes().then(r => setOpciones(o => ({ ...o, comprobantes: r.data.results || r.data }))).catch(() => {});
    getCentrosCosto().then(r => setOpciones(o => ({ ...o, centros: r.data.results || r.data }))).catch(() => {});
    getDatosGenerales().then(r => setOrg(r.data)).catch(() => {});
  }, []);

  const consultar = useCallback((f, o) => {
    setLoading(true);
    const params = {
      fecha_desde: f.fecha_desde || undefined,
      fecha_hasta: f.fecha_hasta || undefined,
      comprobante: f.comprobante.length ? f.comprobante.join(',') : undefined,
      centro_costo: f.centro_costo.length ? f.centro_costo.join(',') : undefined,
      con_saldo_anterior: f.con_saldo_anterior ? 'si' : 'no',
      orden: o.campo,
      dir: o.dir,
    };
    Object.keys(params).forEach(k => params[k] === undefined && delete params[k]);
    getLibroDiario(params)
      .then(r => setData(r.data))
      .catch(err => toast.error(err.response?.data?.detail || 'Error al consultar el Libro Diario'))
      .finally(() => setLoading(false));
  }, []);

  // Rehidratar preferencias y lanzar una sola consulta inicial
  useEffect(() => {
    if (!prefsListo || hidratado) return;
    const guardados = prefs?.['libro_diario'];
    const f = guardados?.filtros ? { ...FLT, ...guardados.filtros } : FLT;
    const o = guardados?.orden || ORDEN_DEFECTO;
    setFiltros(f);
    setOrden(o);
    setHidratado(true);
    consultar(f, o);
  }, [prefsListo, hidratado, prefs, consultar]);

  // Persistir filtros y orden
  useEffect(() => {
    if (!hidratado || !guardarPrefs) return;
    const t = setTimeout(() => {
      guardarPrefs({ 'libro_diario': { filtros, orden } });
    }, 600);
    return () => clearTimeout(t);
  }, [hidratado, filtros, orden]);

  const ordenarPor = (campo) => {
    const nuevo = orden.campo === campo
      ? { campo, dir: orden.dir === 'asc' ? 'desc' : 'asc' }
      : { campo, dir: 'asc' };
    setOrden(nuevo);
    if (data) consultar(filtros, nuevo);
  };

  const ThOrden = ({ campo, className = '', style = {}, children }) => {
    const activo = orden.campo === campo;
    const desc = activo && orden.dir === 'desc';
    return (
      <th className={className} onClick={() => ordenarPor(campo)}
        style={{ cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap', ...style }}
        title={`Ordenar por ${children}`}>
        {children}
        <i className={`bi ${desc ? 'bi-caret-down-fill' : 'bi-caret-up-fill'} ms-1 ${activo ? '' : 'opacity-25'}`}></i>
      </th>
    );
  };

  const limpiar = () => {
    setFiltros(FLT);
    setOrden(ORDEN_DEFECTO);
    if (data) consultar(FLT, ORDEN_DEFECTO);
  };

  const numFilas = data?.filas?.length || 0;
  const totalSaldoResumen = (data?.resumen || [])
    .reduce((s, r) => s + (parseFloat(r.saldo) || 0), 0);

  // ── Imprimir / PDF (A5 horizontal) ────────────────────────────────────
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const imprimirPDF = () => {
    if (!data || numFilas === 0) return;
    const orgNombre = esc(org?.NombreOrganizacion || '');
    const orgNit    = esc(org?.NIT || '');
    const orgLogo   = esc(org?.LogoDeLaOrganizacion || '');
    const desde = esc(formatDate(data.fecha_desde || filtros.fecha_desde));
    const hasta = esc(formatDate(data.fecha_hasta || filtros.fecha_hasta));

    const filasHTML = data.filas.map(r => `
      <tr class="fila">
        <td>${esc(formatDate(r.fecha))}</td>
        <td class="cen">${esc(r.cod_comprob)}</td>
        <td class="cen">${esc(r.num_comprob)}</td>
        <td class="cen">${esc(r.item_comprob)}</td>
        <td>${esc(r.cuenta)}${r.cuenta_descripcion ? ` ${esc(r.cuenta_descripcion)}` : ''}</td>
        <td>${esc(r.centro_costo)}${r.cc_descripcion ? ` ${esc(r.cc_descripcion)}` : ''}</td>
        <td>${esc(r.doc_ref)}</td>
        <td class="cen"></td>
        <td>${esc(r.cedula)} ${esc(r.tercero_nombre)}</td>
        <td>${esc(r.descripcion)}</td>
        <td class="der">${esc(celdaNum(r.debito))}</td>
        <td class="der">${esc(celdaNum(r.credito))}</td>
      </tr>`).join('');

    const resumenHTML = data.resumen.map(r => `
      <tr class="fila">
        <td>${esc(r.cuenta)}${r.descripcion ? ` ${esc(r.descripcion)}` : ''}</td>
        <td>${esc(r.centro_costo)}${r.cc_descripcion ? ` ${esc(r.cc_descripcion)}` : ''}</td>
        <td class="der">${esc(celdaNum(r.saldo_inicial))}</td>
        <td class="der">${esc(celdaNum(r.total_debitos))}</td>
        <td class="der">${esc(celdaNum(r.total_creditos))}</td>
        <td class="der negrita">${esc(celdaNum(r.saldo))}</td>
      </tr>`).join('');

    const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8"/>
  <title>Libro Diario</title>
  <style>
    @page { size: A5 landscape; margin: 6mm; }
    * { box-sizing:border-box; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
    body { font-family:Arial,sans-serif; font-size:6.5px; color:#111; margin:0; }
    .enc { display:flex; align-items:flex-start; gap:4mm; border-bottom:1.5px solid #333; padding-bottom:2mm; margin-bottom:2.5mm; }
    .enc-logo { flex:0 0 34mm; display:flex; flex-direction:column; align-items:center; text-align:center; }
    .enc-logo img { max-height:14mm; max-width:34mm; object-fit:contain; display:block; }
    .enc-nit { font-size:6.5px; color:#444; margin-top:1mm; }
    .enc-texto { flex:1; }
    .enc-nombre { font-size:12px; font-weight:700; }
    .enc-titulo { font-size:12px; font-weight:700; margin-top:1.5mm; }
    .enc-fecha { font-size:7.5px; margin-top:1mm; }
    table { width:100%; border-collapse:collapse; table-layout:fixed; margin-bottom:3mm; }
    th, td { border:1px solid #999; padding:1px 2px; overflow:hidden; }
    th { background:#e9ecef; font-size:6px; text-transform:uppercase; }
    td { font-size:6.3px; }
    .cen { text-align:center; }
    .der { text-align:right; white-space:nowrap; }
    .negrita { font-weight:bold; }
    tr.total td { font-weight:bold; background:#f1f3f5; }
    tr.total { break-inside:avoid; page-break-inside:avoid; }
    .subtitulo { font-size:8px; font-weight:bold; margin:2mm 0 1mm; break-after:avoid; page-break-after:avoid; }
    thead { display:table-header-group; }
    tr.fila { break-inside:avoid; page-break-inside:avoid; }
    .firmas { display:grid; grid-template-columns:repeat(4,1fr); gap:4mm; margin-top:10mm; break-inside:avoid; page-break-inside:avoid; }
    .firma .linea { height:12mm; border-bottom:1px solid #333; }
    .firma .cargo { text-align:center; font-size:7px; margin-top:1.5mm; }
  </style>
</head>
<body>
  <div class="enc">
    <div class="enc-logo">
      ${orgLogo ? `<img id="logo-org" src="${orgLogo}" alt="Logo"/>` : ''}
      ${orgNit ? `<div class="enc-nit">NIT: ${orgNit}</div>` : ''}
    </div>
    <div class="enc-texto">
      ${orgNombre ? `<div class="enc-nombre">${orgNombre}</div>` : ''}
      <div class="enc-titulo">Libro Diario</div>
      <div class="enc-fecha">Desde: ${desde} &nbsp;|&nbsp; Hasta: ${hasta}</div>
    </div>
  </div>
  <table>
    <colgroup>
      <col style="width:11.25mm"/><col style="width:11mm"/><col style="width:10mm"/>
      <col style="width:8mm"/><col style="width:27mm"/><col style="width:12.6mm"/>
      <col style="width:16mm"/><col style="width:4mm"/><col style="width:26mm"/>
      <col style="width:32.15mm"/><col style="width:20mm"/><col style="width:20mm"/>
    </colgroup>
    <thead>
      <tr>
        <th>Fecha</th><th>Comprob</th><th>Numero</th><th>Item</th>
        <th>Cuenta</th><th>C.Costos</th><th>DocRef</th><th class="cen">✓</th>
        <th>Tercero</th><th>Descripcion</th><th class="der">Debito</th>
        <th class="der">Credito</th>
      </tr>
    </thead>
    <tbody>
      ${filasHTML}
      <tr class="total">
        <td colspan="10">TOTALES GENERALES</td>
        <td class="der">${esc(celdaNum(data.total_debitos))}</td>
        <td class="der">${esc(celdaNum(data.total_creditos))}</td>
      </tr>
    </tbody>
  </table>
  <div class="subtitulo">Resumen por cuenta y C.Costos</div>
  <table style="width:162.5mm; table-layout:fixed;">
    <colgroup>
      <col style="width:48mm"/><col style="width:28mm"/><col style="width:21.5mm"/>
      <col style="width:21.5mm"/><col style="width:21.5mm"/><col style="width:22mm"/>
    </colgroup>
    <thead>
      <tr>
        <th>Cuenta</th><th>C.Costos</th><th class="der">Saldo anterior</th>
        <th class="der">Total debitos</th><th class="der">Total creditos</th>
        <th class="der">Saldo</th>
      </tr>
    </thead>
    <tbody>
      ${resumenHTML}
      <tr class="total">
        <td colspan="2">TOTAL</td>
        <td class="der"></td>
        <td class="der">${esc(celdaNum(data.total_debitos))}</td>
        <td class="der">${esc(celdaNum(data.total_creditos))}</td>
        <td class="der">${esc(celdaNum(totalSaldoResumen))}</td>
      </tr>
    </tbody>
  </table>
  <div class="firmas">
    ${['Gestionado', 'Revisado', 'Entrega', 'Recibe'].map(cargo => `
      <div class="firma"><div class="linea"></div><div class="cargo">${cargo}</div></div>`).join('')}
  </div>
</body>
</html>`;

    const win = window.open('', '_blank', 'width=900,height=600');
    if (!win) { toast.error('Permita las ventanas emergentes para generar el PDF'); return; }
    win.document.open();
    win.document.write(html);
    win.document.close();
    const lanzar = () => { win.focus(); win.print(); };
    const logo = win.document.getElementById('logo-org');
    if (logo && !logo.complete) {
      logo.onload = () => setTimeout(lanzar, 100);
      logo.onerror = () => setTimeout(lanzar, 100);
      setTimeout(lanzar, 2000);
    } else {
      setTimeout(lanzar, 250);
    }
  };

  return (
    <MainLayout>
      <TopBar title="Libro Diario">
        <span className="text-muted small">
          · {data ? `${numFilas} movimiento(s) · ${data.resumen.length} cuenta(s)` : 'Detalle cronológico de movimientos contables'}
        </span>
      </TopBar>
      <div className="p-4">
        {/* Filtros */}
        <div className="card border-0 shadow-sm mb-3">
          <div className="card-body py-2">
            <div className="d-flex align-items-end gap-2 flex-wrap">
              <div className="d-flex flex-column gap-1" style={{ width: 130, flex: '0 0 130px' }}>
                <input type="date" className="form-control form-control-sm" style={{ fontSize: '0.75rem' }}
                  value={filtros.fecha_desde} title="Fecha inicio"
                  onChange={e => {
                    const v = e.target.value;
                    const hasta = ultimoDiaDelMes(v);
                    setFiltros(f => ({ ...f, fecha_desde: v, ...(hasta ? { fecha_hasta: hasta } : {}) }));
                  }}
                  onKeyDown={e => { if (e.key === 'Enter') consultar(filtros, orden); }} />
                <input type="date" className="form-control form-control-sm" style={{ fontSize: '0.75rem' }}
                  value={filtros.fecha_hasta} title="Fecha final"
                  onChange={e => setFiltros(f => ({ ...f, fecha_hasta: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') consultar(filtros, orden); }} />
              </div>
              <div style={{ flex: '1 1 110px', minWidth: 80, maxWidth: 160 }}>
                <label className="form-label small mb-1 text-nowrap">Comprobante</label>
                <MultiSelect options={opciones.comprobantes} value={filtros.comprobante}
                  menuMinWidth={150} getKey={c => c.codigo} getLabel={c => c.codigo}
                  onChange={v => setFiltros(f => ({ ...f, comprobante: v }))} />
              </div>
              <div style={{ flex: '1 1 120px', minWidth: 90, maxWidth: 200 }}>
                <label className="form-label small mb-1 text-nowrap">Centro de Costo</label>
                <MultiSelect options={opciones.centros} value={filtros.centro_costo}
                  menuMinWidth={240} getKey={c => c.codigo} getLabel={c => `${c.codigo} - ${c.descripcion}`}
                  onChange={v => setFiltros(f => ({ ...f, centro_costo: v }))} />
              </div>
              <div className="d-flex align-items-center pb-1">
                <div className="form-check mb-0">
                  <input className="form-check-input" type="checkbox" id="con_saldo_anterior"
                    checked={filtros.con_saldo_anterior}
                    onChange={e => {
                      const f = { ...filtros, con_saldo_anterior: e.target.checked };
                      setFiltros(f);
                      if (data) consultar(f, orden);
                    }} />
                  <label className="form-check-label small text-nowrap" htmlFor="con_saldo_anterior">
                    Con saldo anterior
                  </label>
                </div>
              </div>
              <div className="d-flex gap-1 ms-auto pb-0">
                <button className="btn btn-outline-danger btn-sm text-nowrap" onClick={limpiar}>
                  <i className="bi bi-x-circle me-1"></i>Limpiar
                </button>
                <button className="btn btn-outline-secondary btn-sm text-nowrap"
                  onClick={imprimirPDF} disabled={!data || numFilas === 0}>
                  <i className="bi bi-printer me-1"></i>Imprimir / PDF
                </button>
                <button className="btn btn-primary btn-sm text-nowrap" onClick={() => consultar(filtros, orden)}>
                  <i className="bi bi-search me-1"></i>Buscar
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Resultados */}
        <div className="card border-0 shadow-sm">
          {loading ? <div className="p-4"><Spinner /></div> : !data ? (
            <div className="card-body text-center text-muted py-5">
              <i className="bi bi-search display-5 d-block mb-2 text-secondary"></i>
              Aplique los filtros y presione <strong>Buscar</strong> para generar el informe.
            </div>
          ) : numFilas === 0 ? (
            <div className="card-body text-center text-muted py-5">
              <i className="bi bi-inbox display-5 d-block mb-2 text-secondary"></i>
              Sin movimientos para los filtros seleccionados.
            </div>
          ) : (
            <>
              <div className="table-responsive" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
                <table className="table table-sm table-bordered align-middle mb-0"
                  style={{ tableLayout: 'fixed', width: '100%', minWidth: 1296 }}>
                  <thead className="table-dark" style={{ position: 'sticky', top: 0, zIndex: 1 }}>
                    <tr>
                      <ThOrden campo="fecha" style={{ width: 92 }}>Fecha</ThOrden>
                      <ThOrden campo="cod_comprob" className="text-center" style={{ width: 70 }}>Comprob</ThOrden>
                      <ThOrden campo="num_comprob" className="text-center" style={{ width: 62 }}>Numero</ThOrden>
                      <ThOrden campo="item_comprob" className="text-center" style={{ width: 48 }}>Item</ThOrden>
                      <ThOrden campo="cuenta" style={{ width: 180 }}>Cuenta</ThOrden>
                      <ThOrden campo="centro_costo" style={{ width: 84 }}>C.Costos</ThOrden>
                      <ThOrden campo="doc_ref" className="text-center" style={{ width: 90 }}>DocRef</ThOrden>
                      <ThOrden campo="tercero" style={{ width: 190 }}>Tercero</ThOrden>
                      <ThOrden campo="descripcion" style={{ width: 240 }}>Descripcion</ThOrden>
                      <ThOrden campo="debito" className="text-end" style={{ width: 120 }}>Debito</ThOrden>
                      <ThOrden campo="credito" className="text-end" style={{ width: 120 }}>Credito</ThOrden>
                    </tr>
                  </thead>
                  <tbody>
                    {data.filas.map((r, i) => (
                      <tr key={i}>
                        <td className="small text-nowrap">{formatDate(r.fecha)}</td>
                        <td className="small text-center text-truncate" title={r.cod_comprob}>
                          <code>{r.cod_comprob}</code>
                        </td>
                        <td className="small text-center">{r.num_comprob}</td>
                        <td className="small text-center">{r.item_comprob}</td>
                        <td className="small" title={r.cuenta_descripcion || ''}>
                          <span className="fw-semibold">{r.cuenta}</span>
                          {r.cuenta_descripcion && (
                            <span className="text-muted ms-1" style={{ fontSize: '0.8em' }}>
                              {r.cuenta_descripcion}
                            </span>
                          )}
                        </td>
                        <td className="small" title={r.cc_descripcion || ''}>
                          <span className="fw-semibold">{r.centro_costo}</span>
                          {r.cc_descripcion && (
                            <span className="text-muted ms-1" style={{ fontSize: '0.8em' }}>
                              {r.cc_descripcion}
                            </span>
                          )}
                        </td>
                        <td className="small text-center">{r.doc_ref}</td>
                        <td className="small" style={{ maxWidth: 190 }}>
                          <span className="text-muted me-1">{r.cedula}</span>
                          <span title={r.tercero_nombre || ''} className="d-inline-block text-truncate"
                            style={{ maxWidth: 130, verticalAlign: 'bottom' }}>
                            {r.tercero_nombre}
                          </span>
                        </td>
                        <td className="small" style={{ maxWidth: 240, overflowWrap: 'anywhere' }}
                          title={r.descripcion || ''}>{r.descripcion}</td>
                        <td className="small text-end text-nowrap">{celdaNum(r.debito)}</td>
                        <td className="small text-end text-nowrap">{celdaNum(r.credito)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="table-info fw-bold">
                      <td colSpan={9}>TOTALES GENERALES</td>
                      <td className="text-end">{celdaNum(data.total_debitos)}</td>
                      <td className="text-end">{celdaNum(data.total_creditos)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Resumen por cuenta + centro de costo */}
              <div className="card-body border-top">
                <div className="d-flex align-items-center gap-2 mb-2">
                  <h6 className="mb-0">Resumen por cuenta y C.Costos</h6>
                  {filtros.con_saldo_anterior && (
                    <span className="badge bg-light text-dark border small">
                      <i className="bi bi-clock-history me-1"></i>Incluye saldo anterior
                    </span>
                  )}
                </div>
                <div className="table-responsive" style={{ maxWidth: 760 }}>
                  <table className="table table-sm table-bordered align-middle mb-0"
                    style={{ width: 720, tableLayout: 'fixed' }}>
                    <thead className="table-light">
                      <tr>
                        <th style={{ width: 300 }}>Cuenta</th>
                        <th style={{ width: 120 }}>C.Costos</th>
                        <th className="text-end" style={{ width: 75 }}>Saldo anterior</th>
                        <th className="text-end" style={{ width: 75 }}>Total debitos</th>
                        <th className="text-end" style={{ width: 75 }}>Total creditos</th>
                        <th className="text-end" style={{ width: 75 }}>Saldo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.resumen.map(r => (
                        <tr key={`${r.cuenta}-${r.centro_costo}`}>
                          <td className="small" title={r.descripcion || ''}>
                            <span className="fw-semibold">{r.cuenta}</span>
                            {r.descripcion && <span className="text-muted ms-1">{r.descripcion}</span>}
                          </td>
                          <td className="small" title={r.cc_descripcion || ''}>
                            <span className="fw-semibold">{r.centro_costo}</span>
                            {r.cc_descripcion && (
                              <span className="text-muted ms-1">{r.cc_descripcion}</span>
                            )}
                          </td>
                          <td className="small text-end text-nowrap">{celdaNum(r.saldo_inicial)}</td>
                          <td className="small text-end text-nowrap">{celdaNum(r.total_debitos)}</td>
                          <td className="small text-end text-nowrap">{celdaNum(r.total_creditos)}</td>
                          <td className="small text-end text-nowrap fw-semibold">{celdaNum(r.saldo)}</td>
                        </tr>
                      ))}
                      <tr className="table-info fw-bold">
                        <td colSpan={2}>TOTAL</td>
                        <td className="text-end"></td>
                        <td className="text-end">{celdaNum(data.total_debitos)}</td>
                        <td className="text-end">{celdaNum(data.total_creditos)}</td>
                        <td className="text-end">{celdaNum(totalSaldoResumen)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </MainLayout>
  );
}
