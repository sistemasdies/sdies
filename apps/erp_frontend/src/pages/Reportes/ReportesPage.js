import { useState, useEffect } from 'react';
import MainLayout from '../../components/layout/MainLayout';
import TopBar from '../../components/layout/TopBar';
import MultiSelect from '../../components/common/MultiSelect';
import { getBalanceGeneral, getEstadoResultados, getBalanceComprobacion } from '../../api/reportes';
import { getComprobantes } from '../../api/comprobantes';
import { getCuentas } from '../../api/cuentas';
import { getCentrosCosto } from '../../api/centrosCosto';
import { getDatosGenerales } from '../../api/datosGenerales';
import { formatMoney } from '../../utils/formato';
import toast from 'react-hot-toast';
import Spinner from '../../components/common/Spinner';
import { usePerm } from '../../hooks/usePerm';
import { usePreferencias } from '../../hooks/usePreferencias';

const NIVELES = [
  { valor:'1', label:'1 Principal' },
  { valor:'2', label:'2 General' },
  { valor:'3', label:'3 Mayor' },
  { valor:'4', label:'4 Detalle' },
  { valor:'5', label:'5 Centro de Costos' },
  { valor:'6', label:'6 Tercero' },
];

const NIVEL_ESTILO = {
  '1': { bg: '#343a40', color: '#ffffff', bold: true },
  '2': { bg: '#f1f3f7', color: '#000000' },
  '3': { color: '#495057' },
  '4': { color: '#212529' },
  '5': { bg: '#eef6ff', color: '#2c6fbb' },
  '6': { bg: '#fafbff', color: '#6c757d' },
};

export default function ReportesPage() {
  const { canAdd } = usePerm('/reportes');
  const { data, guardar, estaListo } = usePreferencias();
  const hoy = new Date().toISOString().split('T')[0];
  const [tipo,    setTipo]    = useState('balance_general');
  const [desde,   setDesde]   = useState(`${new Date().getFullYear()}-01-01`);
  const [hasta,   setHasta]   = useState(hoy);
  const [niveles, setNiveles] = useState(NIVELES.map(n => n.valor));
  const [libro,   setLibro]   = useState([]);
  const [cuenta,  setCuenta]  = useState([]);
  const [centro,  setCentro]  = useState([]);
  const [mostrarCeros, setMostrarCeros] = useState(false);
  const [mostrarCuenta, setMostrarCuenta] = useState(true);
  const [opciones, setOpciones] = useState({ comprobantes:[], cuentas:[], centros:[] });
  const [dataR,   setDataR]   = useState(null);
  const [loading, setLoading] = useState(false);
  const [org,     setOrg]     = useState(null);

  useEffect(() => {
    getComprobantes().then(r => setOpciones(o => ({ ...o, comprobantes:r.data.results || r.data }))).catch(()=>{});
    getCuentas({ page_size: 10000 }).then(r => setOpciones(o => ({ ...o, cuentas:r.data.results || r.data }))).catch(()=>{});
    getCentrosCosto().then(r => setOpciones(o => ({ ...o, centros:r.data.results || r.data }))).catch(()=>{});
    getDatosGenerales().then(r => setOrg(r.data)).catch(()=>{});
  }, []);

  // Rehidratar desde preferencias una vez cargadas
  useEffect(() => {
    if (!estaListo || !data) return;
    const p = data['reportes'] || {};
    if (p.tipo)            setTipo(p.tipo);
    if (p.desde && p.desde !== '') setDesde(p.desde);
    if (p.hasta && p.hasta !== '') setHasta(p.hasta);
    if (p.nivel)  {
      const arr = Array.isArray(p.nivel) ? p.nivel : String(p.nivel).split(',');
      const validos = arr.map(x => String(x).trim()).filter(x => NIVELES.some(n => n.valor === x));
      if (validos.length) setNiveles(validos);
    }
    if (Array.isArray(p.libro))  setLibro(p.libro);
    if (Array.isArray(p.cuenta)) setCuenta(p.cuenta);
    if (Array.isArray(p.centro)) setCentro(p.centro);
    if (typeof p.mostrar_ceros === 'boolean') setMostrarCeros(p.mostrar_ceros);
  }, [estaListo]);

  // Guardar en preferencias cada vez que cambian los filtros
  const persistir = (obj) => guardar({ 'reportes': { ...(data?.['reportes']||{}), ...obj } });

  const generar = async () => {
    setLoading(true);
    try {
      let res;
      if      (tipo === 'balance_general')      res = await getBalanceGeneral({ fecha_hasta: hasta });
      else if (tipo === 'estado_resultados')    res = await getEstadoResultados({
        fecha_desde: desde, fecha_hasta: hasta,
        centro: centro.length ? centro.join(',') : undefined,
      });
      else                                      res = await getBalanceComprobacion({
        fecha_desde: desde, fecha_hasta: hasta,
        nivel: niveles.length ? `${Math.max(...niveles.map(Number))}` : '6',
        libro:  libro.length  ? libro.join(',')  : undefined,
        cuenta: cuenta.length ? cuenta.join(',') : undefined,
        centro: centro.length ? centro.join(',') : undefined,
      });
      setDataR(res.data);
    } catch { toast.error('Error al generar reporte'); }
    finally { setLoading(false); }
  };

  const onTipo  = (v) => { setTipo(v); setDataR(null); persistir({ tipo: v }); };
  const onDesde = (v) => { setDesde(v); setDataR(null); persistir({ desde: v }); };
  const onHasta = (v) => { setHasta(v); setDataR(null); persistir({ hasta: v }); };
  const toggleNivel = (v) => {
    setNiveles(prev => prev.includes(v) ? prev.filter(x => x !== v) : [...prev, v]);
    setDataR(null); persistir({ nivel: (niveles.includes(v) ? niveles.filter(x => x !== v) : [...niveles, v]) });
  };
  const setTodosNiveles = () => { setNiveles(NIVELES.map(n => n.valor)); setDataR(null); persistir({ nivel: NIVELES.map(n => n.valor) }); };
  const onLibro = (v) => { setLibro(v); setDataR(null); persistir({ libro: v }); };
  const onCuenta= (v) => { setCuenta(v); setDataR(null); persistir({ cuenta: v }); };
  const onCentro= (v) => { setCentro(v); setDataR(null); persistir({ centro: v }); };
  const onCeros = (v) => { setMostrarCeros(v); persistir({ mostrar_ceros: v }); };

  const filaEsCero = (r) => !r.anterior && !r.debitos && !r.creditos && !r.saldo;
  const filaVisible = (r) => (niveles.length === 0 || niveles.includes(r.nivel)) && (mostrarCeros || !filaEsCero(r));
  const tamanioNivel = (n) => `${[16, 14.5, 14, 13.5, 13, 12.5][Math.min(5, Math.max(0, (parseInt(n, 10) || 1) - 1))]}px`;

  // ── Impresión / PDF (A4) ──────────────────────────────────────────────
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g,
    c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  const filaVer = (r) => (niveles.length === 0 || niveles.includes(r.nivel)) && (mostrarCeros || !filaEsCero(r));

  const CSS_PRINT = `
    @page {
      size: A4 portrait;
      margin: 10mm 10mm 20mm;
      @bottom-right {
        content: "p. " counter(page) "/" counter(pages);
        display: block;
        width: 100%;
        text-align: right;
        vertical-align: middle;
        font-family: 'Segoe UI', Roboto, Arial, sans-serif;
        font-size: 10px;
        font-weight: 600;
        color: #111;
      }
    }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; }
    body { font-family: 'Segoe UI', Roboto, Arial, sans-serif; font-size: 11px; color: #111; }
    table.pagina { width: 100%; border-collapse: collapse; margin: 0; }
    table.pagina thead { display: table-header-group; }
    table.pagina tfoot { display: table-footer-group; }
    td.ph, td.pb, td.pf { border: none; padding: 0; }
    table.pagina > tbody > tr { break-inside: auto; page-break-inside: auto; }
    .enc { border-bottom: 2px solid #444; padding-bottom: 3mm; margin-bottom: 4mm; }
    .enc-top { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; }
    .enc-logo { justify-self: start; }
    .enc-logo img { max-height: 14mm; max-width: 36mm; object-fit: contain; display: block; }
    .enc-nit { font-size: 9px; color: #333; margin-top: 1mm; }
    .enc-nombre { font-size: 16px; font-weight: 700; text-align: center; }
    .enc-titulo { font-size: 14px; font-weight: 600; text-align: center; margin-top: 2mm; }
    .enc-fecha { font-size: 11px; color: #444; text-align: center; margin-top: 1mm; }
    .pie { border-top: 1px solid #999; padding-top: 2mm; margin-top: 4mm; font-size: 9px; color: #333; text-align: center; }
    .ecuacion { text-align: center; font-size: 11px; margin: 0 0 12px; }
    h2 { font-size: 12.5px; margin: 12px 0 4px; break-after: avoid; page-break-after: avoid; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    th, td { border: 1px solid #888; padding: 3px 6px; }
    th { background: #e9ecef; text-align: left; }
    code { font-size: 10px; }
    .num { text-align: right; white-space: nowrap; }
    .tot td { font-weight: bold; background: #f1f3f5; }
    .seccion { break-inside: avoid; page-break-inside: avoid; }
    .seccion.partible { break-inside: auto; page-break-inside: auto; }
  `;

  const tablaSimple = (filas, total, etiquetaTotal) => `
    <table>
      <thead><tr>${mostrarCuenta ? '<th>Código</th>' : ''}<th>Descripción</th><th class="num">Saldo</th></tr></thead>
      <tbody>
        ${(filas || []).map(c => {
          const nivel = parseInt(c.nivel, 10) || 1;
          const pad = (nivel - 1) * 12;
          const bold = c.es_padre ? 'font-weight:600;' : '';
          const fontSize = nivel === 1 ? 'font-size:13px;' : (nivel === 2 ? 'font-size:12px;' : '');
          return `<tr style="${fontSize}">
            ${mostrarCuenta ? `<td><code style="${fontSize}">${esc(c.codigo)}</code></td>` : ''}
            <td style="padding-left:${pad}px;${bold}">${esc(c.descripcion)}</td>
            <td class="num" style="${bold}">${esc(formatMoney(c.saldo))}</td>
          </tr>`;
        }).join('')}
      </tbody>
      <tfoot><tr class="tot">
        <td colspan="${mostrarCuenta ? 2 : 1}">${esc(etiquetaTotal)}</td>
        <td class="num">${esc(formatMoney(total))}</td>
      </tr></tfoot>
    </table>`;

  const seccion = (titulo, color, filas, total, etiquetaTotal) => {
    const partible = (filas && filas.length >= 4) ? ' partible' : '';
    return `
    <section class="seccion${partible}">
      <h2 style="border-left:6px solid ${color};padding-left:8px;">${esc(titulo)}</h2>
      ${tablaSimple(filas, total, etiquetaTotal)}
    </section>`;
  };

  const TITULOS = {
    balance_general: 'Bilan comptable',
    estado_resultados: 'Compte de résultats',
    balance_comprobacion: 'Balance des comptes / Balance générale',
  };

  const buildHtml = () => {
    const titulo = TITULOS[tipo] || 'Reporte';
    const orgNombre = esc(org?.NombreOrganizacion || '');
    const orgNit    = esc(org?.NIT || '');
    const orgLogo   = org?.LogoDeLaOrganizacion || '';
    const piePartes = [org?.direccion, org?.email, org?.telefono]
      .map(x => String(x || '').trim()).filter(Boolean).map(esc);
    const filasCuentas = [
      ...(dataR.rows || []),
      ...(dataR.activos || []), ...(dataR.pasivos || []),
      ...(dataR.patrimonio || []), ...(dataR.ingresos_rows || []),
      ...(dataR.gastos_rows || []),
    ];
    const descripcionCuenta = (codigo, defecto) =>
      opciones.cuentas.find(c => c.codigo === codigo)?.descripcion
      || filasCuentas.find(c => c.codigo === codigo)?.descripcion
      || defecto;

    const fechaTexto = tipo === 'balance_general'
      ? esc(hasta)
      : `${esc(desde)} — ${esc(hasta)}`;

    const encabezado = `
      <div class="enc">
        <div class="enc-top">
          <div class="enc-logo">
            ${orgLogo ? `<img id="logo-org" src="${esc(orgLogo)}" alt="Logo">` : ''}
            ${orgNit ? `<div class="enc-nit">NIT: ${orgNit}</div>` : ''}
          </div>
          <div class="enc-nombre">${orgNombre}</div>
          <div></div>
        </div>
        <div class="enc-titulo">${esc(titulo)}</div>
        <div class="enc-fecha">${fechaTexto}</div>
      </div>`;

    const pie = `<div class="pie">${piePartes.join(' &nbsp;|&nbsp; ')}</div>`;
    let cuerpo = '';

    if (tipo === 'balance_general') {
      cuerpo = `
        <div class="ecuacion">${esc(descripcionCuenta('1', 'Activos'))} ${esc(formatMoney(dataR.total_activos))} = ${esc(descripcionCuenta('2', 'Pasivos'))} ${esc(formatMoney(dataR.total_pasivos))} + ${esc(descripcionCuenta('3', 'Patrimonio'))} ${esc(formatMoney(dataR.total_patrimonio))} + ${esc(descripcionCuenta('4', 'Ingresos'))} ${esc(formatMoney(dataR.ingresos))} - ${esc(descripcionCuenta('5', 'Gastos'))} ${esc(formatMoney(dataR.gastos))}</div>
        ${seccion(descripcionCuenta('1', 'ACTIVOS'), '#198754', dataR.activos, dataR.total_activos, `Total ${descripcionCuenta('1', 'ACTIVOS')}`)}
        ${seccion(descripcionCuenta('2', 'PASIVOS'), '#dc3545', dataR.pasivos, dataR.total_pasivos, `Total ${descripcionCuenta('2', 'PASIVOS')}`)}
        ${seccion(descripcionCuenta('3', 'PATRIMONIO'), '#0d6efd', dataR.patrimonio, dataR.total_patrimonio, `Total ${descripcionCuenta('3', 'PATRIMONIO')}`)}
        ${seccion(descripcionCuenta('4', 'INGRESOS'), '#0dcaf0', dataR.ingresos_rows, dataR.ingresos, `Total ${descripcionCuenta('4', 'INGRESOS')}`)}
        ${seccion(descripcionCuenta('5', 'GASTOS'), '#fd7e14', dataR.gastos_rows, dataR.gastos, `Total ${descripcionCuenta('5', 'GASTOS')}`)}
      `;
    } else if (tipo === 'estado_resultados') {
      const util = dataR.utilidad;
      cuerpo = `
        ${seccion(descripcionCuenta('4', 'INGRESOS'), '#0dcaf0', dataR.ingresos_rows, dataR.ingresos, `Total ${descripcionCuenta('4', 'INGRESOS')}`)}
        ${seccion(descripcionCuenta('5', 'GASTOS'), '#fd7e14', dataR.gastos_rows, dataR.gastos, `Total ${descripcionCuenta('5', 'GASTOS')}`)}
        <table>
          <tr class="tot">
            <td>${util >= 0 ? 'UTILIDAD DEL PERÍODO' : 'PÉRDIDA DEL PERÍODO'}</td>
            <td class="num">${esc(formatMoney(util))}</td>
          </tr>
        </table>
      `;
    } else {
      const filas = (dataR.rows || []).filter(filaVer);
      const filaTotales = dataR.totales ? `<tr class="tot">
        <td colspan="${mostrarCuenta ? 2 : 1}">TOTALES</td>
        <td class="num">${esc(formatMoney(dataR.totales.anterior))}</td>
        <td class="num">${esc(formatMoney(dataR.totales.debitos))}</td>
        <td class="num">${esc(formatMoney(dataR.totales.creditos))}</td>
        <td class="num">${esc(formatMoney(dataR.totales.saldo))}</td>
      </tr>` : '';
      cuerpo = `
        <table>
          <thead><tr>
            ${mostrarCuenta ? '<th>Cuenta</th>' : ''}
            <th>Descripción</th>
            <th class="num">Saldo Anterior</th><th class="num">Débitos</th>
            <th class="num">Créditos</th><th class="num">Nuevo Saldo</th>
          </tr></thead>
          <tbody>
            ${filas.map(r => {
              const indentDesc = r.tipo === 'cuenta'
                ? Math.max(0, (parseInt(r.nivel, 10) || 1) - 1)
                : (r.tipo === 'centro' ? 4 : 5);
              const bold = r.es_padre ? 'font-weight:600;' : '';
              return `<tr style="${bold}">
                ${mostrarCuenta ? `<td><code>${esc(r.codigo)}</code></td>` : ''}
                <td style="padding-left:${indentDesc * 16 + 4}px">${esc(r.descripcion)}</td>
                <td class="num">${esc(formatMoney(r.anterior))}</td>
                <td class="num">${esc(formatMoney(r.debitos))}</td>
                <td class="num">${esc(formatMoney(r.creditos))}</td>
                <td class="num">${esc(formatMoney(r.saldo))}</td>
              </tr>`;
            }).join('')}
            ${filaTotales}
          </tbody>
        </table>
      `;
    }

    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>${CSS_PRINT}</style></head><body><table class="pagina"><thead><tr><td class="ph">${encabezado}</td></tr></thead><tbody><tr><td class="pb">${cuerpo}</td></tr></tbody><tfoot><tr><td class="pf">${pie}</td></tr></tfoot></table></body></html>`;
  };

  const imprimirPDF = () => {
    if (!dataR) { toast.error('Primero genere el reporte'); return; }
    const win = window.open('', '_blank', 'width=1000,height=750');
    if (!win) { toast.error('Permita las ventanas emergentes para generar el PDF'); return; }
    win.document.open();
    win.document.write(buildHtml());
    win.document.close();
    const lanzar = () => { win.focus(); win.print(); };
    const logo = win.document.getElementById('logo-org');
    if (logo && !logo.complete) {
      logo.onload = () => setTimeout(lanzar, 100);
      logo.onerror = () => setTimeout(lanzar, 100);
      setTimeout(lanzar, 2000); // respaldo por si la imagen tarda en cargar
    } else {
      setTimeout(lanzar, 250);
    }
  };

  // Fila de Balance General / Estado de Resultados: indenta según nivel y
  // resalta los renglones de cuentas superiores (padre).
  const filaCuenta = (c) => {
    const pad = c.nivel ? (c.nivel - 1) * 14 : 0;
    const bold = c.es_padre ? 'fw-semibold' : '';
    return (
      <tr key={c.codigo} className={bold}>
        {mostrarCuenta && <td><code className="small">{c.codigo}</code></td>}
        <td className="small" style={{ paddingLeft: pad }}>{c.descripcion}</td>
        <td className={`text-end small ${bold}`}>{formatMoney(c.saldo)}</td>
      </tr>
    );
  };

  return (
    <MainLayout>
      <TopBar title="Reportes Financieros" />
      <div className="p-4">
        {/* Filtros */}
        <div className="card border-0 shadow-sm mb-4">
          <div className="card-body">
            <div className="row g-3 align-items-end">
              <div className={tipo === 'estado_resultados' ? 'col-md-3' : 'col-md-4'}>
                <label className="form-label small fw-semibold">Tipo de reporte</label>
                <select className="form-select" value={tipo}
                  onChange={e => onTipo(e.target.value)}>
                  <option value="balance_general">Balance General</option>
                  <option value="estado_resultados">Estado de Resultados (P&G)</option>
                  <option value="balance_comprobacion">Balance de Comprobación</option>
                </select>
              </div>
              {tipo !== 'balance_general' && (
                <div className="col-md-2">
                  <label className="form-label small fw-semibold">Desde</label>
                  <input type="date" className="form-control" value={desde}
                    onChange={e => onDesde(e.target.value)} />
                </div>
              )}
              <div className="col-md-2">
                <label className="form-label small fw-semibold">Hasta</label>
                <input type="date" className="form-control" value={hasta}
                  onChange={e => onHasta(e.target.value)} />
              </div>
              {tipo === 'estado_resultados' && (
                <div className="col-md-3">
                  <label className="form-label small fw-semibold">Centros de costo</label>
                  <MultiSelect options={opciones.centros}
                    value={centro} onChange={onCentro}
                    getKey={c => c.codigo}
                    getLabel={c => `${c.codigo} — ${c.descripcion}`}
                    placeholder="Todos" />
                </div>
              )}
              <div className="col-md-2">
                <div className="form-check mb-2">
                  <input className="form-check-input" type="checkbox" id="mostrar-cuenta"
                    checked={mostrarCuenta} onChange={e => setMostrarCuenta(e.target.checked)} />
                  <label className="form-check-label small fw-semibold" htmlFor="mostrar-cuenta">
                    Mostrar Cuenta
                  </label>
                </div>
                <div className="d-flex gap-2">
                  <button className="btn btn-success" style={{ width: '45%' }} onClick={generar} disabled={loading || !canAdd}>
                    Generar
                  </button>
                  <button className="btn btn-danger" style={{ width: '45%' }} onClick={imprimirPDF} disabled={!dataR || loading}>
                    PDF
                  </button>
                </div>
              </div>
            </div>

            {tipo === 'balance_comprobacion' && (
              <>
                <hr className="my-3" />
                <div className="row g-2 align-items-end">
                  <div className="col-md-4">
                    <label className="form-label small fw-semibold">Niveles</label>
                    <div className="d-flex flex-wrap gap-2 align-items-center">
                      {NIVELES.map(n => (
                        <div key={n.valor} className="form-check form-check-inline mb-0">
                          <input className="form-check-input" type="checkbox"
                            value={n.valor} id={`nivel-${n.valor}`}
                            checked={niveles.includes(n.valor)}
                            onChange={() => toggleNivel(n.valor)} />
                          <label className="form-check-label small" htmlFor={`nivel-${n.valor}`}>
                            {n.label}
                          </label>
                        </div>
                      ))}
                      <button type="button" className="btn btn-sm btn-outline-secondary"
                        onClick={setTodosNiveles}>
                        <i className="bi bi-check2-all me-1"></i>Todos
                      </button>
                      <div className="form-check mb-0">
                        <input className="form-check-input" type="checkbox" id="mostrar-ceros"
                          checked={mostrarCeros} onChange={e => onCeros(e.target.checked)} />
                        <label className="form-check-label small" htmlFor="mostrar-ceros">
                          Ceros
                        </label>
                      </div>
                    </div>
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small fw-semibold">Libros</label>
                    <MultiSelect options={opciones.comprobantes}
                      value={libro} onChange={onLibro}
                      getKey={c => c.codigo}
                      getLabel={c => `${c.codigo} — ${c.descripcion || ''}`}
                      placeholder="Todos" />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label small fw-semibold">Cuentas</label>
                    <MultiSelect options={opciones.cuentas}
                      value={cuenta} onChange={onCuenta}
                      getKey={c => c.codigo}
                      getLabel={c => `${c.codigo} — ${c.descripcion}`}
                      placeholder="Todas" />
                  </div>
                  <div className="col-md-2">
                    <label className="form-label small fw-semibold">Centros de costo</label>
                    <MultiSelect options={opciones.centros}
                      value={centro} onChange={onCentro}
                      getKey={c => c.codigo}
                      getLabel={c => `${c.codigo} — ${c.descripcion}`}
                      placeholder="Todos" />
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {loading && <Spinner text="Generando reporte..." />}

        {/* ── Balance General ── */}
        {dataR && tipo === 'balance_general' && (
          <div>
            {/* Ecuación contable */}
            <div className={`alert ${dataR.ecuacion_ok ? 'alert-success' : 'alert-danger'} d-flex align-items-center gap-2 mb-4`}>
              <i className={`bi ${dataR.ecuacion_ok ? 'bi-check-circle-fill' : 'bi-x-circle-fill'}`}></i>
              <span>
                <strong>Ecuación contable:</strong>&nbsp;
                Activos {formatMoney(dataR.total_activos)} =
                Pasivos {formatMoney(dataR.total_pasivos)} +
                Patrimonio {formatMoney(dataR.total_patrimonio)} +
                Ingresos {formatMoney(dataR.ingresos)} -
                Gastos {formatMoney(dataR.gastos)}
                &nbsp;{dataR.ecuacion_ok ? '✓ Cuadra' : <>✗ No cuadra — Diferencia: {formatMoney(dataR.diferencia)}</>}
              </span>
            </div>

            <div className="row g-3">
              {/* Activos */}
              <div className="col-md-4">
                <div className="card border-0 shadow-sm h-100">
                  <div className="card-header bg-success text-white fw-semibold">
                    <i className="bi bi-bank me-2"></i>ACTIVOS
                  </div>
                  <div className="table-responsive" style={{maxHeight:400,overflowY:'auto'}}>
                    <table className="table table-sm mb-0">
                      <tbody>
                        {(dataR.activos||[]).map(filaCuenta)}
                      </tbody>
                      <tfoot className="table-success fw-bold">
                        <tr>
                          <td colSpan={mostrarCuenta ? 2 : 1}>Total Activos</td>
                          <td className="text-end">{formatMoney(dataR.total_activos)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              </div>

              {/* Pasivos */}
              <div className="col-md-4">
                <div className="card border-0 shadow-sm h-100">
                  <div className="card-header bg-danger text-white fw-semibold">
                    <i className="bi bi-credit-card me-2"></i>PASIVOS
                  </div>
                  <div className="table-responsive" style={{maxHeight:400,overflowY:'auto'}}>
                    <table className="table table-sm mb-0">
                      <tbody>
                        {(dataR.pasivos||[]).map(filaCuenta)}
                      </tbody>
                      <tfoot className="table-danger fw-bold">
                        <tr>
                          <td colSpan={mostrarCuenta ? 2 : 1}>Total Pasivos</td>
                          <td className="text-end">{formatMoney(dataR.total_pasivos)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              </div>

              {/* Patrimonio */}
              <div className="col-md-4">
                <div className="card border-0 shadow-sm h-100">
                  <div className="card-header bg-primary text-white fw-semibold">
                    <i className="bi bi-shield-check me-2"></i>PATRIMONIO
                  </div>
                  <div className="table-responsive" style={{maxHeight:400,overflowY:'auto'}}>
                    <table className="table table-sm mb-0">
                      <tbody>
                        {(dataR.patrimonio||[]).map(filaCuenta)}
                      </tbody>
                      <tfoot className="table-primary fw-bold">
                        <tr>
                          <td colSpan={mostrarCuenta ? 2 : 1}>Total Patrimonio</td>
                          <td className="text-end">{formatMoney(dataR.total_patrimonio)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              </div>
            </div>

            {/* Ingresos y Gastos */}
            <div className="row g-3 mt-0">
              <div className="col-md-6">
                <div className="card border-0 shadow-sm h-100">
                  <div className="card-header bg-info text-white fw-semibold">
                    <i className="bi bi-graph-up-arrow me-2"></i>INGRESOS
                  </div>
                  <div className="table-responsive" style={{maxHeight:400,overflowY:'auto'}}>
                    <table className="table table-sm mb-0">
                      <tbody>
                        {(dataR.ingresos_rows||[]).map(filaCuenta)}
                      </tbody>
                      <tfoot className="table-info fw-bold">
                        <tr>
                          <td colSpan={mostrarCuenta ? 2 : 1}>Total Ingresos</td>
                          <td className="text-end">{formatMoney(dataR.ingresos)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              </div>
              <div className="col-md-6">
                <div className="card border-0 shadow-sm h-100">
                  <div className="card-header bg-secondary text-white fw-semibold">
                    <i className="bi bi-graph-down-arrow me-2"></i>GASTOS
                  </div>
                  <div className="table-responsive" style={{maxHeight:400,overflowY:'auto'}}>
                    <table className="table table-sm mb-0">
                      <tbody>
                        {(dataR.gastos_rows||[]).map(filaCuenta)}
                      </tbody>
                      <tfoot className="table-secondary fw-bold">
                        <tr>
                          <td colSpan={mostrarCuenta ? 2 : 1}>Total Gastos</td>
                          <td className="text-end">{formatMoney(dataR.gastos)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── Estado de Resultados ── */}
        {dataR && tipo === 'estado_resultados' && (
          <div className="row g-3">
            <div className="col-md-6">
              <div className="card border-0 shadow-sm">
                <div className="card-header bg-info text-white fw-semibold">
                  <i className="bi bi-graph-up-arrow me-2"></i>INGRESOS
                </div>
                <div className="table-responsive" style={{maxHeight:350,overflowY:'auto'}}>
                  <table className="table table-sm mb-0">
                    <tbody>
                      {(dataR.ingresos_rows||[]).map(filaCuenta)}
                    </tbody>
                    <tfoot className="table-info fw-bold">
                      <tr>
                        <td colSpan={mostrarCuenta ? 2 : 1}>Total Ingresos</td>
                        <td className="text-end">{formatMoney(dataR.ingresos)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
            <div className="col-md-6">
              <div className="card border-0 shadow-sm">
                <div className="card-header bg-secondary text-white fw-semibold">
                  <i className="bi bi-graph-down-arrow me-2"></i>GASTOS
                </div>
                <div className="table-responsive" style={{maxHeight:350,overflowY:'auto'}}>
                  <table className="table table-sm mb-0">
                    <tbody>
                      {(dataR.gastos_rows||[]).map(filaCuenta)}
                    </tbody>
                    <tfoot className="table-secondary fw-bold">
                      <tr>
                        <td colSpan={mostrarCuenta ? 2 : 1}>Total Gastos</td>
                        <td className="text-end">{formatMoney(dataR.gastos)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>

            {/* Resultado */}
            <div className="col-12">
              <div className={`card border-0 shadow-sm ${dataR.utilidad >= 0 ? 'bg-success' : 'bg-danger'} text-white`}>
                <div className="card-body d-flex justify-content-between align-items-center">
                  <div>
                    <h5 className="mb-0 fw-bold">
                      {dataR.utilidad >= 0 ? 'UTILIDAD DEL PERÍODO' : 'PÉRDIDA DEL PERÍODO'}
                    </h5>
                    <small className="opacity-75">{dataR.fecha_desde} al {dataR.fecha_hasta}</small>
                  </div>
                  <h3 className="mb-0 fw-bold">{formatMoney(dataR.utilidad)}</h3>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── Balance de Comprobación ── */}
        {dataR && tipo === 'balance_comprobacion' && (
          <div className="card border-0 shadow-sm">
            <div className="card-header bg-white fw-semibold">
              Balance de Comprobación
            </div>
            <div className="table-responsive">
              <table className="table table-sm table-hover mb-0">
                <thead>
                  <tr>
                    {mostrarCuenta && <th style={{ backgroundColor:'#006064', color:'#fff', fontSize:'0.95rem' }}>Cuenta</th>}
                    <th style={{ backgroundColor:'#006064', color:'#fff', fontSize:'0.95rem' }}>Descripción</th>
                    <th className="text-end" style={{ backgroundColor:'#006064', color:'#fff', fontSize:'0.95rem' }}>Saldo Anterior</th>
                    <th className="text-end" style={{ backgroundColor:'#006064', color:'#fff', fontSize:'0.95rem' }}>Débitos</th>
                    <th className="text-end" style={{ backgroundColor:'#006064', color:'#fff', fontSize:'0.95rem' }}>Créditos</th>
                    <th className="text-end" style={{ backgroundColor:'#006064', color:'#fff', fontSize:'0.95rem' }}>Nuevo Saldo</th>
                  </tr>
                </thead>
                <tbody>
                  {(dataR.rows||[]).filter(filaVisible).map((r, i) => {
                    const padCodigo = r.tipo === 'centro' ? '2ch' : (r.tipo === 'cedula' ? '2rem' : '0');
                    const indentDesc = r.tipo === 'cuenta'
                      ? Math.max(0, parseInt(r.nivel, 10) - 1)
                      : (r.tipo === 'centro' ? 4 : 5);
                    const esDetalle = r.tipo !== 'cuenta';
                    const esCedula = r.tipo === 'cedula';
                    const esSin = r.codigo === 'SIN';
                    const fs = tamanioNivel(r.nivel);
                    const it = esCedula ? 'italic' : 'normal';
                    const est = NIVEL_ESTILO[r.nivel] || {};
                    const bgCelda = est.bg ? { backgroundColor: est.bg } : {};
                    const blanca = r.nivel === '1';
                    const cBase = blanca ? '#ffffff' : undefined;
                    const cAnterior = blanca ? (r.anterior < 0 ? '#ffb3b3' : '#ffffff') : undefined;
                    const cSaldo = r.nivel === '1' ? (r.saldo < 0 ? '#ffb3b3' : '#ffffff')
                      : (r.nivel === '2' || r.nivel === '3') ? '#000000'
                      : undefined;
                    const saldoCls = (r.nivel === '2' || r.nivel === '3')
                      ? 'text-end fw-bold'
                      : `text-end fw-semibold ${r.saldo < 0 ? 'text-danger' : 'text-success'}`;
                    const estiloFila = {
                      ...(est.color ? { color: est.color } : {}),
                      fontWeight: r.es_padre || est.bold ? 600 : 'normal',
                    };
                    return (
                      <tr key={`${r.tipo}-${r.codigo}-${i}`}
                        className={r.es_padre ? 'fw-semibold' : ''}
                        style={estiloFila}>
                        {mostrarCuenta && (
                        <td style={{ ...bgCelda, color: cBase }}>
                          <span style={{ paddingLeft: padCodigo }}>
                            <code className="small" style={{ fontStyle: it }}>{r.codigo}</code>
                          </span>
                        </td>
                        )}
                        <td className="small" style={{ paddingLeft: indentDesc * 16 + 4, fontStyle: it, ...bgCelda, color: cBase }}>
                          {esSin && <i className="bi bi-dash-circle me-1"></i>}
                          {r.descripcion} {esSin && <em className="text-muted">(sin dato asignado)</em>}
                        </td>
                        <td className={`text-end ${r.anterior < 0 ? 'text-danger' : ''}`} style={{ fontSize: fs, fontStyle: it, ...bgCelda, color: cAnterior }}>
                          {esDetalle ? formatMoney(r.anterior) : <strong>{formatMoney(r.anterior)}</strong>}
                        </td>
                        <td className={`text-end ${esDetalle ? '' : 'fw-semibold'}`} style={{ fontSize: fs, fontStyle: it, ...bgCelda, color: cBase }}>{formatMoney(r.debitos)}</td>
                        <td className={`text-end ${esDetalle ? '' : 'fw-semibold'}`} style={{ fontSize: fs, fontStyle: it, ...bgCelda, color: cBase }}>{formatMoney(r.creditos)}</td>
                        <td className={saldoCls} style={{ fontSize: fs, fontStyle: it, ...bgCelda, color: cSaldo }}>
                          {formatMoney(r.saldo)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                {dataR.totales && (
                  <tfoot className="table-dark">
                    <tr>
                      <td colSpan={mostrarCuenta ? 2 : 1}>TOTALES</td>
                      <td className={`text-end ${dataR.totales.anterior < 0 ? 'text-danger' : ''}`}>
                        {formatMoney(dataR.totales.anterior)}
                      </td>
                      <td className="text-end">{formatMoney(dataR.totales.debitos)}</td>
                      <td className="text-end">{formatMoney(dataR.totales.creditos)}</td>
                      <td className={`text-end ${dataR.totales.saldo < 0 ? 'text-danger' : 'text-success'}`}>
                        {formatMoney(dataR.totales.saldo)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
              {(dataR.rows||[]).filter(filaVisible).length === 0 && (
                <div className="text-center text-muted py-4">
                  <i className="bi bi-inbox me-2"></i>Sin movimientos en el rango seleccionado.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </MainLayout>
  );
}