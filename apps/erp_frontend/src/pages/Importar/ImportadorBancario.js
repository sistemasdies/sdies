import { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import {
  analizarExtracto, getReglas,
  createRegla, updateRegla, deleteRegla, createCuentaContraparte,
  getBorradores, guardarBorrador, bloquearBorrador, deleteBorrador, exportarBorrador,
} from '../../api/banking';
import { getCuentas } from '../../api/cuentas';
import { getComprobantes, getSiguienteNumero } from '../../api/comprobantes';
import { getTerceros } from '../../api/terceros';
import { getCentrosCosto } from '../../api/centrosCosto';
import { formatMoney } from '../../utils/formato';
import { usePreferencias } from '../../hooks/usePreferencias';

// ── Utilidades de texto / CSV ─────────────────────────────────────────────
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

// Normalización para comparar conceptos: minúsculas, sin tildes y con
// separadores simples. Debe parecerse a la del backend (conciliacion.py).
const normalizarTexto = (s) => String(s || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

const detectarSep = (linea) => {
  const t = (linea.match(/\t/g) || []).length;
  const c = (linea.match(/,/g) || []).length;
  const s = (linea.match(/;/g) || []).length;
  return t >= c && t >= s ? '\t' : s > c ? ';' : ',';
};

const parsearFecha = (valor) => {
  const t = String(valor || '').trim();
  if (!t) return '';
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})-(\d{1,2})-(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
};

// El periodo del borrador es el año-mes de la fecha MENOR de todo el extracto
// (aunque el archivo traiga varios meses).
const detectarPeriodo = (rows, mapeo) => {
  const idx = mapeo?.fecha;
  let menor = '';
  (rows || []).forEach(v => {
    const raw = Array.isArray(v)
      ? (idx != null && idx >= 0 ? v[idx] : '')
      : (v && v.fecha);
    const f = parsearFecha(raw);
    if (f && (!menor || f < menor)) menor = f;
  });
  return menor ? menor.slice(0, 7) : '';
};

const parseMoney = (valor) => {
  let s = String(valor || '').replace(/[^\d.,-]/g, '').trim();
  if (!s || s === '-') return 0;
  const neg = s.startsWith('-');
  s = s.replace(/-/g, '');
  if (s.includes(',') && s.includes('.')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }
  const n = parseFloat(s);
  if (Number.isNaN(n)) return 0;
  return neg ? -n : n;
};

// ── Mapeo de columnas del banco ───────────────────────────────────────────
const CAMPOS = [
  { id: 'fecha',              label: 'Fecha' },
  { id: 'monto',              label: 'Monto' },
  { id: 'transaction',        label: 'Transaccion' },
  { id: 'communications',     label: 'Comunicacion' },
  { id: 'numero_transaccion', label: 'Numero Transaccion' },
  { id: 'cuenta_contraparte', label: 'Cuenta de la contraparte' },
  { id: 'codepostal',         label: 'Code Postal' },
];

// Columnas del extracto que se ignoran por completo (no se mapean ni se muestran).
const COLUMNAS_IGNORAR = ['device', 'bic', 'codepays', 'codepais'];

const ALIASES = {
  fecha:              ['fecha', 'fechavalor', 'fechacontable', 'fechamovimiento', 'date'],
  monto:              ['monto', 'valor', 'importe', 'valoroperacion', 'montodelmovimiento', 'valorbruto'],
  transaction:        ['transaction', 'transactie', 'tipotransaccion', 'tipodetransaccion'],
  communications:     ['communications', 'communication', 'communicatie', 'comunicaciones', 'comunicacion', 'mededeling', 'message'],
  numero_transaccion: ['numerotransaccion', 'numerodetransaccion', 'nrotransaccion', 'nrotrans', 'secuencia', 'numerosecuencia', 'consecutivo', 'transaccion'],
  cuenta_contraparte: ['cuentadelacontraparte', 'cuentacontraparte', 'cuentadestino', 'cuentaorigen', 'cuentabeneficiario', 'cuentatercero'],
  codepostal:         ['codepostal', 'codigopostal', 'postalcode', 'codigo postal', 'codigopostalbeneficiario'],
};

const detectarMapeo = (headers) => {
  const idx = {};
  const asignados = new Set();
  headers.forEach((h, i) => {
    const hn = norm(h);
    let mejor = null, mejorLen = -1;
    Object.entries(ALIASES).forEach(([campo, aliases]) => {
      if (asignados.has(campo)) return;
      aliases.forEach(alias => {
        const an = norm(alias);
        if (an && hn.includes(an) && an.length > mejorLen) {
          mejor = campo; mejorLen = an.length;
        }
      });
    });
    if (mejor) { idx[mejor] = i; asignados.add(mejor); }
  });
  return idx;
};

// ── Extracción de DocSoporte / DocRef ──────────────────────────────────────
// Recibe las columnas (Transaction, Communications) por separado para aplicar
// correctamente la regla de "segunda aparición en la misma columna".
const extraerDocSoporte = (columnas) => {
  const cols = (columnas || []).map(c => String(c || ''));

  // a) +++contenido+++ (solo lo que está entre las dos marcas, sin los +++).
  for (const col of cols) {
    const m = col.match(/\+\+\+([^+]+)\+\+\+/);
    if (m) return m[1].trim().slice(0, 15);
  }

  // b) "Ref. :" → lo que sigue hasta el siguiente espacio.
  //    Tolerante a mayúsculas/minúsculas y acento (Réf). Si aparece dos veces
  //    en la MISMA columna, se toma la segunda.
  for (const col of cols) {
    const refs = [...col.matchAll(/r[ée]f\.?\s*:\s*(\S+)/gi)];
    if (refs.length) {
      const elegido = refs.length >= 2 ? refs[1][1] : refs[0][1];
      return elegido.slice(0, 15);
    }
  }
  return '';
};

// ── Observación para MoviCont ──────────────────────────────────────────────
// Comunicación + " " + Transacción (cadenas originales del CSV), con espacios
// colapsados, frases repetidas eliminadas (se conserva la primera aparición)
// y truncada a 200 caracteres (máximo de MoviCont.observacion).
const construirObservacion = (comunicacion, transaccion) => {
  const texto = [comunicacion, transaccion]
    .map(s => String(s || ''))
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!texto) return '';

  let palabras = texto.split(' ');

  // Elimina frases repetidas de 2+ palabras, comparando sin mayúsculas ni
  // acentos (normalizarTexto). Se repite hasta que no queden duplicados.
  let cambio = true;
  while (cambio) {
    cambio = false;
    const claves = palabras.map(normalizarTexto);
    const borrado = new Array(palabras.length).fill(false);

    for (let L = Math.floor(palabras.length / 2); L >= 2; L--) {
      for (let i = 0; i + L <= palabras.length; i++) {
        if (borrado.slice(i, i + L).some(Boolean)) continue;
        const firma = claves.slice(i, i + L).join(' ');
        if (!firma.replace(/ /g, '')) continue;
        for (let j = i + L; j + L <= palabras.length; j++) {
          if (borrado.slice(j, j + L).some(Boolean)) continue;
          if (claves.slice(j, j + L).join(' ') === firma) {
            for (let k = j; k < j + L; k++) borrado[k] = true;
            cambio = true;
          }
        }
      }
    }
    if (cambio) palabras = palabras.filter((_, i) => !borrado[i]);
  }

  return palabras.join(' ').slice(0, 200).trim();
};

// ── Sugerencia de centro de costo por código postal ─────────────────────────
// Toma el código postal como indicio y devuelve el centro de costo válido más
// parecido: el de 4 dígitos con mayor prefijo común (normalmente el que
// empieza por el mismo dígito). Si no hay coincidencia, devuelve ''.
const sugerirCentroCosto = (codepostal, centros) => {
  const cp = String(codepostal || '').replace(/\D/g, '').slice(0, 4);
  if (!cp) return '';
  const candidatos = centros.filter(c => /^\d{4}$/.test(c.codigo));
  let mejor = '', mejorScore = 0;
  for (const c of candidatos) {
    let i = 0;
    while (i < cp.length && i < c.codigo.length && cp[i] === c.codigo[i]) i++;
    if (i > mejorScore) { mejorScore = i; mejor = c.codigo; }
  }
  return mejorScore >= 1 ? mejor : '';
};

// ── Autocompletar (lista desplegable controlada) ───────────────────────────
// Sustituye al <datalist> nativo para controlar con precisión cuándo está
// abierta la lista: con la lista abierta las flechas/Enter navegan la lista;
// cerrada, delegan al padre (navegación entre celdas/renglones).
const Autocompletar = ({
  value, onChange, options = [], campo, placeholder, onNavegarFila, onAvanzar, onRellenarAbajo, onSalir,
}) => {
  const [abierto, setAbierto] = useState(false);
  const [resaltado, setResaltado] = useState(0);

  const filtradas = useMemo(() => {
    const q = String(value || '').toLowerCase().trim();
    if (!q) return options;
    return options.filter(o =>
      o.value.toLowerCase().includes(q) || o.label.toLowerCase().includes(q));
  }, [options, value]);

  const cerrar = () => { setAbierto(false); setResaltado(0); };
  const elegir = (o) => { onChange(o.value); cerrar(); };

  const onKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault();
      if (onRellenarAbajo) onRellenarAbajo();
      return;
    }
    if (e.key === 'ArrowDown') {
      if (abierto && filtradas.length) {
        e.preventDefault();
        setResaltado(r => (r + 1) % filtradas.length);
      } else if (onNavegarFila) {
        onNavegarFila('ArrowDown');
      }
    } else if (e.key === 'ArrowUp') {
      if (abierto && filtradas.length) {
        e.preventDefault();
        setResaltado(r => (r - 1 + filtradas.length) % filtradas.length);
      } else if (onNavegarFila) {
        onNavegarFila('ArrowUp');
      }
    } else if (e.key === 'Enter') {
      if (abierto && filtradas.length) {
        e.preventDefault();
        elegir(filtradas[resaltado]);
      } else if (onAvanzar) {
        onAvanzar();
      }
    } else if (e.key === 'Escape') {
      cerrar();
    }
  };

  return (
    <div className="position-relative">
      <input className="form-control form-control-sm"
        data-campo={campo}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(e) => { onChange(e.target.value); setAbierto(true); setResaltado(0); }}
        onFocus={() => { setAbierto(true); setResaltado(0); }}
        onBlur={() => { if (onSalir) onSalir(); setTimeout(cerrar, 120); }}
        onKeyDown={onKeyDown} />
      {abierto && filtradas.length > 0 && (
        <ul className="dropdown-menu show"
          style={{
            position: 'absolute', top: '100%', left: 0, width: '100%',
            maxHeight: 220, overflowY: 'auto', fontSize: '0.8rem',
            padding: 0, margin: 0, zIndex: 1050,
            background: '#fff', border: '1px solid #ced4da',
            boxShadow: '0 2px 6px rgba(0,0,0,0.12)',
          }}>
          {filtradas.slice(0, 100).map((o, idx) => (
            <li key={o.value} style={{ listStyle: 'none' }}>
              <button type="button"
                className="dropdown-item text-start"
                title={`${o.value} — ${o.label}`}
                style={{
                  fontSize: '0.8rem', whiteSpace: 'normal', overflowWrap: 'anywhere',
                  lineHeight: 1.25, color: '#212529',
                  backgroundColor: idx === resaltado ? '#e9ecef' : '#fff',
                }}
                onMouseDown={(e) => { e.preventDefault(); elegir(o); }}
                onMouseEnter={() => setResaltado(idx)}>
                <code style={{ color: '#212529', background: 'none' }}>{o.value}</code>{' '}
                <span style={{ color: '#6c757d' }}>{o.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {abierto && filtradas.length === 0 && (
        <div className="dropdown-menu show p-2 small"
          style={{
            position: 'absolute', top: '100%', left: 0, width: '100%', zIndex: 1050,
            background: '#fff', border: '1px solid #ced4da', color: '#6c757d',
            boxShadow: '0 2px 6px rgba(0,0,0,0.12)',
          }}>
          Sin resultados
        </div>
      )}
    </div>
  );
};

// Checkbox de encabezado: marca/desmarca todas las filas visibles y muestra
// estado indeterminado cuando solo algunas están marcadas.
const CheckTodos = ({ total, marcados, onChange, titulo }) => {
  const todos = total > 0 && marcados === total;
  const algunos = marcados > 0 && marcados < total;
  return (
    <input
      type="checkbox"
      className="form-check-input mt-0 flex-shrink-0"
      title={titulo}
      checked={todos}
      disabled={total === 0}
      ref={el => { if (el) el.indeterminate = algunos; }}
      onClick={e => e.stopPropagation()}
      onChange={e => onChange(e.target.checked)}
    />
  );
};

// Monto editable: al salir del campo se confirma el nuevo valor. El padre
// divide la línea en dos (valor nuevo + resto), conservando el total del grupo.
const MontoEditable = ({ valor, tipo, onCommit, disabled, title }) => {
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState('');
  const cancelar = useRef(false);

  const confirmar = () => {
    setEditando(false);
    if (cancelar.current) { cancelar.current = false; return; }
    const n = parseMoney(texto);
    if (!Number.isFinite(n) || n <= 0) {
      toast.error('Monto inválido');
      return;
    }
    onCommit(Math.round(Math.abs(n) * 100) / 100);
  };

  return (
    <div className="d-flex align-items-center justify-content-end gap-1">
      <span className={`small fw-semibold ${tipo === 'D' ? 'text-danger' : 'text-success'}`}>
        {tipo === 'D' ? '−' : '+'}
      </span>
      <input
        className="form-control form-control-sm text-end fw-semibold"
        style={{ width: 125 }}
        value={editando ? texto : formatMoney(valor)}
        disabled={disabled}
        title={title || 'Editar monto: al salir se divide esta línea en dos y se conserva el total del movimiento'}
        onFocus={(e) => {
          setEditando(true);
          setTexto(String(valor));
          const el = e.target;
          requestAnimationFrame(() => el.select());
        }}
        onChange={(e) => setTexto(e.target.value)}
        onBlur={() => confirmar()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
          else if (e.key === 'Escape') { cancelar.current = true; e.currentTarget.blur(); }
        }}
      />
    </div>
  );
};

// Celda editable para la descripción: solo el lápiz (que aparece al pasar el
// mouse) abre un input. Enter/blur confirma, Esc cancela.
// Muestra un contador del largo que tendría la observación en MoviCont
// (referencia + descripción, con la limpieza que ya hace construirObservacion).
const DescripcionEditable = ({ valor, referencia, infoExtra, editada, onCommit }) => {
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState('');
  const [hover, setHover] = useState(false);
  const cancelar = useRef(false);

  const iniciar = () => {
    setTexto(valor || '');
    cancelar.current = false;
    setEditando(true);
  };

  const confirmar = () => {
    setEditando(false);
    if (cancelar.current) { cancelar.current = false; return; }
    const nuevo = texto.trim();
    if (nuevo !== (valor || '')) onCommit(nuevo);
  };

  // Solo se calcula al editar: evita llamar construirObservacion para las
  // ~1191 filas en cada render de la tabla.
  const n = editando ? construirObservacion(referencia, texto).length : 0;
  const contadorCls = n > 200 ? 'text-danger fw-semibold'
    : n >= 180 ? 'text-warning'
    : 'text-muted';

  if (editando) {
    return (
      <div>
        <input
          autoFocus
          className="form-control form-control-sm"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onBlur={confirmar}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
            else if (e.key === 'Escape') { cancelar.current = true; e.currentTarget.blur(); }
          }}
        />
        <div className={`small ${contadorCls}`} style={{ lineHeight: 1.2 }}>
          {n}/200{n > 200 ? ' · se truncará' : ''}
        </div>
      </div>
    );
  }

  return (
    <div
      style={{ minHeight: '1.4em' }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <span
        style={editada ? { backgroundColor: '#fff3cd', borderRadius: 3, padding: '0 2px' } : undefined}
      >
        {valor}
      </span>
      {referencia && <span className="text-muted"> · {referencia}</span>}
      {infoExtra && <i className="bi bi-card-list ms-1 text-muted" title={infoExtra}></i>}
      <i
        className={`bi ${editada ? 'bi-pencil-fill' : 'bi-pencil'} ms-1 text-muted`}
        style={{ cursor: 'pointer', opacity: (hover || editada) ? 0.8 : 0, transition: 'opacity .1s' }}
        title="Editar descripción"
        onClick={iniciar}
      ></i>
    </div>
  );
};

export default function ImportadorBancario() {
  const [paso, setPaso] = useState(1);
  const [cargando, setCargando] = useState(false);

  // Verificación previa a la importación (simulación sin escrituras)
  const [verificando, setVerificando] = useState(false);
  const [resultado, setResultado] = useState(null);       // última respuesta (simulada o real)
  const [verificado, setVerificado] = useState(false);    // la última verificación no tuvo errores

  // Catálogos
  const [comprobantes, setComprobantes] = useState([]);
  const [cuentas, setCuentas] = useState([]);
  const [terceros, setTerceros] = useState([]);
  const [centros, setCentros] = useState([]);
  const [reglas, setReglas] = useState([]);

  // Selección de contexto
  const [cuentaBanco, setCuentaBanco] = useState('');
  const [comprobante, setComprobante] = useState('');
  const [numInicial, setNumInicial] = useState(null);

  // Ventana flotante de reglas de clasificación
  const [mostrarReglas, setMostrarReglas] = useState(false);
  const [reglaTercero, setReglaTercero] = useState('');
  const [reglaPatron, setReglaPatron] = useState('');
  const [reglaCuenta, setReglaCuenta] = useState('');
  const [reglaCentroCosto, setReglaCentroCosto] = useState('');
  const [reglaValor, setReglaValor] = useState('');
  const [guardandoRegla, setGuardandoRegla] = useState(false);
  const [reglaEditando, setReglaEditando] = useState(null);   // id de la regla en edición

  // Archivo / mapeo
  const [headers, setHeaders] = useState([]);
  const [filas, setFilas] = useState([]);         // filas normalizadas (ya con monto/tipo)
  const [mapeo, setMapeo] = useState({});
  const [nombresExtra, setNombresExtra] = useState([]);

  // Selección del usuario para cada fila del análisis.
  const [seleccion, setSeleccion] = useState([]);

  // Orden de la tabla del wizard (columna y dirección)
  const [orden, setOrden] = useState({ campo: 'monto', dir: -1 });

  // Filtros de la tabla del wizard (por columna y por estado de gestión).
  const [filtroDescripcion, setFiltroDescripcion] = useState('');
  const [filtroMontoDesde, setFiltroMontoDesde] = useState('');
  const [filtroMontoHasta, setFiltroMontoHasta] = useState('');
  const [filtroTercero, setFiltroTercero] = useState('');
  const [filtroCuenta, setFiltroCuenta] = useState('');
  const [filtroCentroCosto, setFiltroCentroCosto] = useState('');
  const [filtroGestion, setFiltroGestion] = useState('todos');

  const limpiarFiltros = () => {
    setFiltroDescripcion('');
    setFiltroMontoDesde('');
    setFiltroMontoHasta('');
    setFiltroTercero('');
    setFiltroCuenta('');
    setFiltroCentroCosto('');
    setFiltroGestion('todos');
  };

  // Borrador persistido en la base de datos (cuenta del banco + periodo)
  const [borradorId, setBorradorId] = useState(null);
  const [borradorListo, setBorradorListo] = useState(false);
  const [guardadoEn, setGuardadoEn] = useState(null);
  const [periodo, setPeriodo] = useState('');
  const [borradoresPendientes, setBorradoresPendientes] = useState([]);
  const [mostrarBorradores, setMostrarBorradores] = useState(false);
  const [bloqueadoPor, setBloqueadoPor] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [errorGuardado, setErrorGuardado] = useState('');
  const [cambiosSinGuardar, setCambiosSinGuardar] = useState(false);
  const borradorFinalizado = useRef(false);
  const avisoBloqueo = useRef(false);
  // Reintento automático y flush al salir de la pantalla.
  const reintentoRef = useRef(null);
  const intentosRef = useRef(0);
  const cambiosRef = useRef(false);
  const datosBorradorRef = useRef({});
  const guardarRef = useRef(null);

  const fileRef = useRef(null);
  const catalogoCargado = useRef(false);

  const { data: prefs, guardar: guardarPrefs, estaListo: prefsListo } = usePreferencias();

  const cargarCatalogos = (forzar = false) => {
    if (catalogoCargado.current && !forzar) return;
    catalogoCargado.current = true;
    const tareas = [
      getComprobantes().then(r => setComprobantes(r.data.results || r.data)).catch(() => {}),
      getCuentas({ page_size: 10000 }).then(r => setCuentas(r.data.results || r.data)).catch(() => {}),
      getTerceros({ page_size: 10000 }).then(r => setTerceros(r.data.results || r.data)).catch(() => {}),
      getCentrosCosto().then(r => setCentros(r.data.results || r.data)).catch(() => {}),
      getReglas({ page_size: 10000 }).then(r => setReglas(r.data.results || r.data)).catch(() => {}),
    ];
    if (forzar) {
      Promise.allSettled(tareas).then(() => toast.success('Catálogos actualizados'));
    }
  };

  useEffect(() => { cargarCatalogos(); }, []);

  // Siguiente número de comprobante (último + 1) al seleccionar el comprobante.
  // El número definitivo lo asigna el servidor al exportar; este solo identifica
  // cada movimiento dentro del borrador.
  useEffect(() => {
    if (!comprobante) { setNumInicial(null); return; }
    getSiguienteNumero(comprobante)
      .then(r => setNumInicial(r.data.siguiente || 1))
      .catch(() => setNumInicial(null));
  }, [comprobante]);

  // Rehidratar parámetros guardados (cuenta del banco y comprobante).
  useEffect(() => {
    if (!prefsListo || !prefs) return;
    const g = prefs['importador_bancario'];
    if (!g) return;
    if (g.cuentaBanco) setCuentaBanco(v => v || g.cuentaBanco);
    if (g.comprobante) setComprobante(v => v || g.comprobante);
  }, [prefsListo]);

  // Persistir parámetros (con debounce)
  useEffect(() => {
    if (!prefsListo || !guardarPrefs) return;
    const t = setTimeout(() => {
      guardarPrefs({ 'importador_bancario': { cuentaBanco, comprobante } });
    }, 600);
    return () => clearTimeout(t);
  }, [cuentaBanco, comprobante, prefsListo]);

  // ── Borrador: estado serializable que se guarda en la base de datos ───────
  const estadoBorrador = useMemo(() => ({
    paso, comprobante, numInicial, headers, filas, mapeo, nombresExtra,
    seleccion, orden,
  }), [paso, comprobante, numInicial, headers, filas, mapeo,
       nombresExtra, seleccion, orden]);

  // Copia siempre actualizada para poder guardar al desmontar/navegar (flush)
  // y para los reintentos, sin depender del cierre del render que los creó.
  datosBorradorRef.current = { cuentaBanco, periodo, datos: estadoBorrador };
  cambiosRef.current = cambiosSinGuardar;

  // Aplica un borrador recibido del servidor al estado del wizard.
  const aplicarBorrador = (b) => {
    const datos = b.datos || {};
    borradorFinalizado.current = false;
    setBorradorId(b.id || null);
    setCuentaBanco(b.cuenta_banco || '');
    setPeriodo(b.periodo || '');
    setPaso(datos.paso || 1);
    setComprobante(datos.comprobante || '');
    setNumInicial(datos.numInicial ?? null);
    setHeaders(datos.headers || []);
    setFilas((datos.filas || []).map((f, i) => ({
      ...f,
      descOriginal: f.descOriginal ?? f.descripcion,
      grupo: f.grupo || `g${i}`,
      grupoTotal: f.grupoTotal != null ? f.grupoTotal : f.monto,
    })));
    setMapeo(datos.mapeo || {});
    setNombresExtra(datos.nombresExtra || []);
    setSeleccion(datos.seleccion || []);
    if (datos.orden) setOrden(datos.orden);
    setBloqueadoPor('');
    avisoBloqueo.current = false;
    setErrorGuardado('');
    setCambiosSinGuardar(false);
    cambiosRef.current = false;
    intentosRef.current = 0;
    if (reintentoRef.current) {
      clearTimeout(reintentoRef.current);
      reintentoRef.current = null;
    }
    setGuardadoEn(b.updated_at ? Date.parse(b.updated_at) : Date.now());
  };

  const reanudarBorrador = async (draft) => {
    try {
      const r = await bloquearBorrador({
        cuenta_banco: draft.cuenta_banco, periodo: draft.periodo,
      });
      aplicarBorrador(r.data);
      setMostrarBorradores(false);
      await cargarBorradores();
      toast.success(`Borrador reanudado: ${draft.periodo}`);
    } catch (err) {
      const data = err.response?.data;
      const por = data?.bloqueado_por;
      if (err.response?.status === 404) {
        toast.error(data?.detail || 'El borrador ya no existe o fue importado.');
        const lista = await cargarBorradores();
        if (!lista || !lista.length) setMostrarBorradores(false);
        return;
      }
      toast.error(por
        ? `El extracto ya está en curso por ${por}.`
        : (data?.detail || 'No se pudo reanudar el borrador'));
    }
  };

  const eliminarBorradorPendiente = async (draft) => {
    if (!window.confirm(`¿Eliminar definitivamente el borrador ${draft.periodo} de la cuenta ${draft.cuenta_banco}?`)) return;
    try {
      await deleteBorrador(draft.id);
      setBorradoresPendientes(x => {
        const resto = x.filter(d => d.id !== draft.id);
        if (!resto.length) setMostrarBorradores(false);
        return resto;
      });
      if (borradorId === draft.id) {
        borradorFinalizado.current = true;
        setBorradorId(null);
        setGuardadoEn(null);
      }
      toast.success('Borrador eliminado');
    } catch {
      toast.error('No se pudo eliminar el borrador');
    }
  };

  // ── Borrador: cargar los activos desde la base de datos ──────────────────
  const cargarBorradores = async (silencioso = true) => {
    // Dos intentos para tolerar fallos transitorios de red. Si ambos fallan,
    // devuelve null y NO limpia la lista actual (evita que "desaparezcan").
    for (let intento = 0; intento < 2; intento += 1) {
      try {
        const r = await getBorradores({ estado: 'activos', page_size: 100 });
        const lista = r.data.results || r.data || [];
        setBorradoresPendientes(lista);
        return lista;
      } catch {
        if (intento === 0) {
          await new Promise(res => setTimeout(res, 600));
        }
      }
    }
    if (!silencioso) toast.error('No se pudieron cargar los borradores');
    return null;
  };

  // Envía el borrador con `keepalive` para no perderlo al desmontar o navegar.
  // Usa el último estado a través de datosBorradorRef (no depende del render).
  const enviarBorradorKeepalive = () => {
    if (borradorFinalizado.current) return;
    const { cuentaBanco: cuenta, periodo: per, datos } = datosBorradorRef.current || {};
    if (!cuenta || !per) return;
    // Sin movimientos no se crea ni sobrescribe un borrador.
    if (!(datos?.filas || []).length) return;
    const token = localStorage.getItem('access_token');
    const rol = localStorage.getItem('rol_activo_id');
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (rol) headers['X-Rol-Activo'] = rol;
    const body = JSON.stringify({ cuenta_banco: cuenta, periodo: per, datos });
    try {
      // keepalive tiene un límite de ~64 KB; si el borrador es mayor se envía
      // sin keepalive (el navegador intentará completarlo igualmente).
      const opciones = { method: 'POST', headers, body };
      if (body.length < 60000) opciones.keepalive = true;
      fetch('/api/banking/borradores/', opciones).catch(() => {});
    } catch {
      // Sin conexión o payload no serializable: se ignora.
    }
  };

  // Reintento automático con espera creciente tras un guardado fallido.
  const programarReintento = () => {
    if (reintentoRef.current) return;
    const esperas = [2000, 5000, 15000, 30000, 60000];
    const espera = esperas[Math.min(intentosRef.current, esperas.length - 1)];
    intentosRef.current += 1;
    reintentoRef.current = setTimeout(() => {
      reintentoRef.current = null;
      guardarRef.current?.({ reintento: true });
    }, espera);
  };

  // Guarda de inmediato el trabajo actual (sin esperar el debounce).
  const guardarAhora = async ({ lanzarError = false, reintento = false } = {}) => {
    if (borradorFinalizado.current) return null;
    if (!cuentaBanco || !periodo) return null;
    // Sin filas no se guarda: evita crear/sobrescribir con un borrador vacío.
    if (!filas.length) return null;
    setGuardando(true);
    try {
      const r = await guardarBorrador({
        cuenta_banco: cuentaBanco, periodo, datos: estadoBorrador,
      });
      setBorradorId(r.data.id);
      setGuardadoEn(Date.now());
      setErrorGuardado('');
      setCambiosSinGuardar(false);
      cambiosRef.current = false;
      intentosRef.current = 0;
      if (reintentoRef.current) {
        clearTimeout(reintentoRef.current);
        reintentoRef.current = null;
      }
      setBorradoresPendientes(x => [r.data, ...x.filter(d => d.id !== r.data.id)]);
      return r.data;
    } catch (err) {
      if (err.response?.status === 409) {
        const por = err.response.data?.bloqueado_por || 'otro usuario';
        setBloqueadoPor(por);
        setCambiosSinGuardar(false);
        cambiosRef.current = false;
        if (!avisoBloqueo.current) {
          avisoBloqueo.current = true;
          toast.error(`El extracto ya está en curso por ${por}.`);
        }
      } else {
        const detalle = err.response?.data?.detail || err.message || 'error de red';
        setErrorGuardado(detalle);
        setCambiosSinGuardar(true);
        cambiosRef.current = true;
        programarReintento();
        if (!reintento) {
          toast.error(`No se pudo guardar el borrador: ${detalle}. Se reintentará automáticamente.`);
        }
      }
      if (lanzarError) throw err;
      return null;
    } finally {
      setGuardando(false);
    }
  };
  guardarRef.current = guardarAhora;

  const abrirBorradores = async () => {
    setMostrarBorradores(true);
    // Asegura que el avance actual esté persistido antes de listar.
    await guardarAhora();
    await cargarBorradores(false);
  };

  useEffect(() => {
    let activo = true;
    cargarBorradores()
      .then(lista => {
        if (!activo) return;
        if (lista?.length) setMostrarBorradores(true);
      })
      .finally(() => { if (activo) setBorradorListo(true); });
    return () => { activo = false; };
  }, []);

  // ── Borrador: flush al salir/navegar y refresco al volver ────────────────
  // Si quedaron cambios sin guardar (por ejemplo, el debounce no llegó a
  // dispararse), se envían al desmontar la pantalla, al ocultar la pestaña o
  // al cerrar/recargar la página. Al volver a la pestaña se refresca la lista
  // de borradores y, si el asistente está vacío, se ofrece reanudarlos.
  useEffect(() => {
    const flush = () => { if (cambiosRef.current) enviarBorradorKeepalive(); };
    const alVolver = () => {
      if (document.visibilityState === 'hidden') return;
      cargarBorradores().then(lista => {
        if (!lista || !lista.length) return;
        const { datos } = datosBorradorRef.current || {};
        const vacio = !(datos?.filas || []).length && (datos?.paso || 1) === 1;
        if (vacio && !borradorFinalizado.current) setMostrarBorradores(true);
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
      else alVolver();
    };
    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
    window.addEventListener('focus', alVolver);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('focus', alVolver);
      document.removeEventListener('visibilitychange', onVisibility);
      if (reintentoRef.current) {
        clearTimeout(reintentoRef.current);
        reintentoRef.current = null;
      }
      flush();
    };
  }, []);

  // ── Borrador: autosave en la base de datos (con debounce) ────────────────
  useEffect(() => {
    if (!borradorListo || borradorFinalizado.current) return;
    if (!cuentaBanco || !periodo) return;
    // Solo se guarda cuando hay movimientos cargados.
    if (!filas.length) return;
    if (bloqueadoPor) return;
    setCambiosSinGuardar(true);
    cambiosRef.current = true;
    // Un cambio nuevo descarta el reintento pendiente; el debounce lo reemplaza.
    if (reintentoRef.current) {
      clearTimeout(reintentoRef.current);
      reintentoRef.current = null;
    }
    intentosRef.current = 0;
    const t = setTimeout(() => { guardarRef.current?.(); }, 700);
    return () => clearTimeout(t);
  }, [estadoBorrador, borradorListo, cuentaBanco, periodo, bloqueadoPor]);


  const parsearCSV = (texto) => {
    const limpio = texto.replace(/^\uFEFF/, '').replace(/\r/g, '');
    const lineas = limpio.split('\n').filter(l => l.trim());
    if (!lineas.length) return { headers: [], filas: [] };
    const sep = detectarSep(lineas[0]);
    const headers = lineas[0].split(sep).map(h => h.trim());
    const filas = lineas.slice(1).map(l => l.split(sep).map(v => v.trim().replace(/^"|"$/g, '')));
    return { headers, filas };
  };

  const onFileChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const esExcel = /\.(xlsx|xls)$/i.test(file.name);
    const reader = new FileReader();
    if (esExcel) {
      reader.onload = (ev) => {
        const wb = XLSX.read(ev.target.result, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
        const headers = (aoa[0] || []).map(h => String(h).trim());
        const filas = aoa.slice(1).map(r => headers.map((_, i) => String(r[i] ?? '').trim()));
        aplicarArchivo(headers, filas);
      };
      reader.readAsArrayBuffer(file);
    } else {
      reader.onload = (ev) => {
        const { headers, filas } = parsearCSV(ev.target.result);
        aplicarArchivo(headers, filas);
      };
      reader.readAsText(file, 'UTF-8');
    }
    e.target.value = '';
  };

  const aplicarArchivo = (headers, filas) => {
    const m = detectarMapeo(headers);
    borradorFinalizado.current = false;
    limpiarFiltros();
    setHeaders(headers);
    setFilas(filas);
    setMapeo(m);
    setPeriodo(detectarPeriodo(filas, m));
    // Un archivo nuevo puede pertenecer a otro periodo: el borrador se vuelve
    // a resolver por (cuenta, periodo) en el siguiente autosave.
    setBorradorId(null);
    setGuardadoEn(null);
    setBloqueadoPor('');
    avisoBloqueo.current = false;
    setErrorGuardado('');
    setCambiosSinGuardar(false);
    cambiosRef.current = false;
    intentosRef.current = 0;
    if (reintentoRef.current) {
      clearTimeout(reintentoRef.current);
      reintentoRef.current = null;
    }
    const usados = new Set(Object.values(m));
    setNombresExtra(headers.filter((h, i) => !usados.has(i) && !COLUMNAS_IGNORAR.includes(norm(h))));
    setPaso(1);
    toast.success(`Archivo leído: ${filas.length} fila(s), ${headers.length} columna(s)`);
  };

  const mapeoCompleto = mapeo.fecha != null && mapeo.transaction != null
    && mapeo.monto != null;

  const construirFilas = () => {
    return filas.map((vals, i) => {
      const get = (campo) => {
        const idx = mapeo[campo];
        return (idx != null && idx >= 0) ? String(vals[idx] ?? '').trim() : '';
      };
      // Una sola columna "Monto": positivo → ingreso (crédito),
      // negativo → gasto (débito, anotado en positivo).
      const montoRaw = parseMoney(get('monto'));
      const tipo = montoRaw > 0 ? 'C' : montoRaw < 0 ? 'D' : '';
      const monto = Math.abs(montoRaw);
      const extra = {};
      headers.forEach((h, hi) => {
        if (Object.values(mapeo).includes(hi)) return;          // ya mapeada
        if (COLUMNAS_IGNORAR.includes(norm(h))) return;          // se ignora
        extra[h] = String(vals[hi] ?? '').trim();
      });
      return {
        _idx: i,
        fecha: parsearFecha(get('fecha')),
        // "Transaction" actúa como descripción/concepto y
        // "Communications" como referencia.
        descripcion: get('transaction'),
        descOriginal: get('transaction'),
        referencia: get('communications'),
        codepostal: get('codepostal'),
        tipo,
        monto,
        numero_transaccion: get('numero_transaccion'),
        cuenta_contraparte: get('cuenta_contraparte'),
        extra,
      };
    });
  };

  const analizar = async () => {
    const normalizadas = construirFilas();
    const conMonto = normalizadas.filter(f => f.tipo);
    if (!conMonto.length) { toast.error('No hay filas con monto válido'); return; }
    if (normalizadas.some(f => !f.fecha)) { toast.error('Hay filas sin fecha válida'); return; }
    setCargando(true);
    try {
      const r = await analizarExtracto({
        filas: normalizadas.map(f => ({
          descripcion: f.descripcion,
          referencia: f.referencia,
          cuenta_contraparte: f.cuenta_contraparte,
          monto: f.tipo === 'D' ? -f.monto : f.monto,
        })),
      });
      const res = r.data.filas || [];
      borradorFinalizado.current = false;
      // El periodo de referencia es el de la fecha menor del extracto.
      setPeriodo(detectarPeriodo(normalizadas));
      // Cada fila pertenece a un grupo (movimiento original). Al dividir un
      // monto, las partes comparten el mismo grupo.
      setFilas(normalizadas.map((f, i) => ({
        ...f, grupo: `g${i}`, grupoTotal: f.monto,
      })));
      setSeleccion(normalizadas.map((f, i) => {
        const a = res[i] || {};
        const auto = a.estado === 'auto' || a.estado === 'propuesta';
        return {
          tercero: a.tercero_sugerido
            || (auto && a.terceros?.[0] ? a.terceros[0].cedula : ''),
          cuenta: a.cuenta_sugerida || '',
          centroCosto: a.centro_costo_sugerido || sugerirCentroCosto(f.codepostal, centros),
          recordar: false,
          terceroOk: false,
          cuentaOk: false,
          centroCostoOk: false,
        };
      }));
      setPaso(2);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Error al analizar');
    } finally { setCargando(false); }
  };

  // Actualiza el valor de un campo. Los checkboxes "gestionado" NO se marcan
  // aquí: se actualizan al salir del textbox (ver marcarGestionado), para no
  // ocultar la fila por los filtros mientras el usuario aún está escribiendo.
  const setSel = (i, campo, valor) =>
    setSeleccion(s => s.map((x, j) => (j === i ? { ...x, [campo]: valor } : x)));

  // Edita la descripción (concepto) de una fila. Reemplaza el texto original.
  const setDescripcion = (i, valor) =>
    setFilas(prev => prev.map((f, j) => (j === i ? { ...f, descripcion: valor } : f)));

  // Marca/desmarca el checkbox "gestionado" de un campo al perder el foco.
  const marcarGestionado = (i, campo) =>
    setSeleccion(s => s.map((x, j) => {
      if (j !== i) return x;
      const ok = campo === 'centroCosto' ? 'centroCostoOk' : `${campo}Ok`;
      return { ...x, [ok]: String(x[campo] ?? '').trim() !== '' };
    }));

  // Orden de foco con Enter: tercero → cuenta → centro de costo → recordar.
  const ORDEN_CAMPOS = ['tercero', 'cuenta', 'centroCosto', 'recordar'];

  // Opciones para los autocompletar.
  const opcionesTerceros = useMemo(() => terceros.map(t => ({ value: t.cedula, label: t.nombre_completo || t.cedula })), [terceros]);
  const opcionesCuentas  = useMemo(() => cuentas.map(c => ({ value: c.codigo, label: c.descripcion })), [cuentas]);
  const opcionesCentros  = useMemo(() => centros.map(c => ({ value: c.codigo, label: c.descripcion })), [centros]);

  const enfocar = (tr, campo) => {
    const el = tr?.querySelector(`[data-campo="${campo}"]`);
    if (!el) return false;
    el.focus();
    if (el.select) el.select();
    return true;
  };

  // Mover al mismo campo de la fila anterior/siguiente.
  const navegarFila = (direccion) => {
    const activo = document.activeElement;
    const campo = activo?.dataset?.campo;
    const tr = activo?.closest('tr');
    if (!campo || !tr) return;
    const destino = direccion === 'ArrowDown' ? tr.nextElementSibling : tr.previousElementSibling;
    enfocar(destino, campo);
  };

  // Avanzar al siguiente campo (o primera celda de la fila siguiente).
  const avanzarCampo = () => {
    const activo = document.activeElement;
    const campo = activo?.dataset?.campo;
    const tr = activo?.closest('tr');
    if (!campo || !tr) return;
    const idx = ORDEN_CAMPOS.indexOf(campo);
    if (idx >= 0 && idx < ORDEN_CAMPOS.length - 1) {
      if (enfocar(tr, ORDEN_CAMPOS[idx + 1])) return;
    }
    enfocar(tr.nextElementSibling, 'tercero');
  };

  // Teclado del checkbox "Recordar" (sin lista): Enter avanza, flechas mueven fila.
  const navegarTeclado = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); avanzarCampo(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); navegarFila(e.key); }
  };

  // ── Aprendizaje (reglas) ─────────────────────────────────────────────────
  const guardarAprendizaje = () => {
    seleccion.forEach((s, i) => {
      const f = filas[i];
      if (!s.recordar || !s.tercero || !s.cuenta) return;
      const valor = f.tipo === 'D' ? -f.monto : f.monto;
      const existente = reglas.find(rg =>
        !rg.patron && rg.tercero === s.tercero && rg.cuenta === s.cuenta &&
        Number(rg.valor || 0) === Number(valor));
      if (existente) {
        // Si la regla ya existía pero aún no tiene centro de costo, se completa.
        if (s.centroCosto && existente.centro_costo !== s.centroCosto) {
          updateRegla(existente.id, { centro_costo: s.centroCosto })
            .then(r => setReglas(x => x.map(rg => rg.id === existente.id ? r.data : rg)))
            .catch(() => {});
        }
      } else {
        const payload = { tercero: s.tercero, cuenta: s.cuenta, patron: '', valor };
        if (s.centroCosto) payload.centro_costo = s.centroCosto;
        createRegla(payload)
          .then(r => setReglas(x => [...x, r.data]))
          .catch(() => {});
      }
      if (f.cuenta_contraparte) {
        createCuentaContraparte({ tercero: s.tercero, numero_cuenta: f.cuenta_contraparte })
          .catch(() => {});
      }
    });
  };

  // ── Reglas: aplicación automática a filas no gestionadas ─────────────────
  // Un movimiento está "gestionado" para la cuenta cuando su checkbox de
  // cuenta está marcado; solo esos quedan fuera del llenado automático.
  const valorConSigno = (f) => (f.tipo === 'D' ? -Number(f.monto) : Number(f.monto));

  // Coincidencia por palabras clave: secuencia de tokens contigua (palabra o
  // frase completa). 'la decima parte' no coincide con 'la decima y ... parte'
  // y 'dime' no coincide con 'dimes'.
  const coincidePatron = (textoNorm, palabraNorm) => {
    const texto = String(textoNorm || '').split(' ').filter(Boolean);
    const clave = String(palabraNorm || '').split(' ').filter(Boolean);
    if (!clave.length || clave.length > texto.length) return false;
    for (let i = 0; i <= texto.length - clave.length; i++) {
      if (clave.every((w, k) => texto[i + k] === w)) return true;
    }
    return false;
  };

  const coincideRegla = (f, s, regla) => {
    if (regla.valor != null && regla.valor !== ''
        && Number(regla.valor) !== valorConSigno(f)) return false;
    const palabras = String(regla.patron || '')
      .split(/[,;]/).map(normalizarTexto).filter(Boolean);
    if (palabras.length) {
      const texto = normalizarTexto(`${f.descripcion || ''} ${f.referencia || ''}`);
      return palabras.some(p => coincidePatron(texto, p));
    }
    // Sin palabras clave: la regla aplica al tercero (criterio).
    if (regla.tercero) return String(s.tercero || '') === String(regla.tercero);
    return false;
  };

  // Aplica la regla a los campos no gestionados. Devuelve cuántos movimientos
  // se modificaron. Las palabras clave mandan; el tercero de una regla por
  // palabras clave se asigna solo si el campo no está gestionado.
  const aplicarRegla = (regla) => {
    if (!seleccion.length) return 0;
    let aplicados = 0;
    const esPatron = String(regla.patron || '').trim() !== '';
    const nuevas = seleccion.map((s, i) => {
      const f = filas[i];
      if (!f || Array.isArray(f) || !f.tipo) return s;
      if (!coincideRegla(f, s, regla)) return s;
      const nueva = { ...s };
      let cambio = false;
      if (esPatron && regla.tercero && !s.terceroOk) {
        nueva.tercero = regla.tercero;
        nueva.terceroOk = true;
        cambio = true;
      }
      if (regla.cuenta && !s.cuentaOk) {
        nueva.cuenta = regla.cuenta;
        nueva.cuentaOk = true;
        cambio = true;
      }
      if (regla.centro_costo && !s.centroCostoOk) {
        nueva.centroCosto = regla.centro_costo;
        nueva.centroCostoOk = true;
        cambio = true;
      }
      if (cambio) aplicados += 1;
      return cambio ? nueva : s;
    });
    if (aplicados > 0) setSeleccion(nuevas);
    return aplicados;
  };

  const limpiarFormRegla = () => {
    setReglaTercero('');
    setReglaPatron('');
    setReglaCuenta('');
    setReglaCentroCosto('');
    setReglaValor('');
  };

  // Carga una regla existente en el formulario para completarla o corregirla.
  const editarRegla = (rg) => {
    setReglaEditando(rg.id);
    setReglaTercero(rg.tercero || '');
    setReglaPatron(rg.patron || '');
    setReglaCuenta(rg.cuenta || '');
    setReglaCentroCosto(rg.centro_costo || '');
    setReglaValor(rg.valor != null ? String(rg.valor) : '');
    const form = document.getElementById('form-regla');
    form?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const cancelarEdicionRegla = () => {
    setReglaEditando(null);
    limpiarFormRegla();
  };

  // Regla que se está editando: si es una regla por tercero (sin palabras
  // clave, creada por "Recordar") se permite guardarla sin palabras clave.
  const reglaOriginal = reglaEditando
    ? reglas.find(r => r.id === reglaEditando)
    : null;
  const esEdicionPorTercero = !!reglaOriginal && !reglaOriginal.patron;

  const guardarRegla = async () => {
    const tercero = reglaTercero.trim();
    const patron = reglaPatron.trim();
    const cuenta = reglaCuenta.trim();
    const centro = reglaCentroCosto.trim();
    // La regla (palabras clave) es obligatoria; las salidas son opcionales
    // pero debe asignar al menos una. Excepción: reglas por tercero.
    if (!patron && !(esEdicionPorTercero && tercero)) {
      toast.error('Indique la regla (palabras clave)');
      return;
    }
    if (!tercero && !cuenta && !centro) {
      toast.error('Indique al menos un campo a asignar: tercero, cuenta o centro de costo');
      return;
    }
    setGuardandoRegla(true);
    try {
      // Se envía el formulario completo para poder quitar campos al editar.
      const payload = {
        patron,
        tercero: tercero || null,
        cuenta: cuenta || null,
        centro_costo: centro || null,
        valor: (reglaValor !== '' && reglaValor != null) ? Number(reglaValor) : null,
      };
      const editando = !!reglaEditando;
      const r = editando
        ? await updateRegla(reglaEditando, payload)
        : await createRegla(payload);
      setReglas(x => editando
        ? x.map(rg => (rg.id === reglaEditando ? r.data : rg))
        : [...x, r.data]);
      const aplicados = aplicarRegla(r.data);
      limpiarFormRegla();
      setReglaEditando(null);
      if (aplicados > 0) {
        toast.success(`${editando ? 'Regla actualizada' : 'Regla guardada'} y aplicada a ${aplicados} movimiento(s)`);
      } else {
        toast.success(editando ? 'Regla actualizada' : 'Regla guardada');
      }
    } catch (err) {
      const data = err.response?.data;
      const detalle = data?.detail
        || (Array.isArray(data) ? data[0] : null)
        || (data && Object.values(data)[0])
        || 'Error al guardar la regla';
      toast.error(typeof detalle === 'string' ? detalle : 'Error al guardar la regla');
    } finally {
      setGuardandoRegla(false);
    }
  };

  // ── Salida MoviCont (partida doble) ──────────────────────────────────────
  // Cada movimiento original genera una línea por cada parte (cuenta del
  // tercero) y una única línea del banco por el total.
  const construirLineas = () => {
    const lineas = [];
    let num = numInicial || 1;

    const grupos = new Map();
    filas.forEach((f, i) => {
      if (!f.tipo) return;
      const s = seleccion[i] || {};
      if (!s.cuenta) return;
      const g = f.grupo || `g${i}`;
      if (!grupos.has(g)) grupos.set(g, []);
      grupos.get(g).push({ f, s });
    });

    grupos.forEach(partes => {
      const base = partes[0].f;
      const numComprob = num;
      num += 1;
      const anio = base.fecha ? base.fecha.slice(0, 4) : '';
      const docRef = `Bank ${anio}-${base.numero_transaccion || numComprob}`.slice(0, 14);
      const docSoporte = extraerDocSoporte([base.descripcion, base.referencia]);
      const observacion = construirObservacion(base.referencia, base.descripcion);
      const tipo = base.tipo;
      let item = 1;

      // Partida doble: una línea por cada parte del movimiento.
      partes.forEach(({ f, s }) => {
        lineas.push({
          cod_comprob: comprobante, num_comprob: numComprob, item_comprob: item++,
          cuenta: s.cuenta, doc_ref: docRef, observacion,
          cedula: s.tercero || null, centro_costo: s.centroCosto || null, doc_soporte: docSoporte,
          vr_debitos: tipo === 'D' ? f.monto : 0,
          vr_creditos: tipo === 'C' ? f.monto : 0,
          fecha: f.fecha || base.fecha,
        });
      });

      // Única línea del banco, por el total del movimiento original.
      if (cuentaBanco) {
        const total = Math.round(
          partes.reduce((n, p) => n + (Number(p.f.monto) || 0), 0) * 100) / 100;
        const s0 = partes[0].s;
        lineas.push({
          cod_comprob: comprobante, num_comprob: numComprob, item_comprob: item++,
          cuenta: cuentaBanco, doc_ref: docRef, observacion,
          cedula: s0.tercero || null, centro_costo: s0.centroCosto || null, doc_soporte: docSoporte,
          vr_debitos: tipo === 'C' ? total : 0,
          vr_creditos: tipo === 'D' ? total : 0,
          fecha: base.fecha,
        });
      }
    });
    return lineas;
  };

  const pendientes = () => filas.filter((f, i) => {
    if (!f.tipo) return false;
    const s = seleccion[i] || {};
    return !s.cuenta || !s.tercero;
  }).length;

  // Movimientos cuya cuenta aún no está marcada como gestionada.
  const pendientesCuenta = useMemo(() => filas.reduce((n, f, i) => {
    if (!f || Array.isArray(f) || !f.tipo) return n;
    return n + ((seleccion[i] || {}).cuentaOk ? 0 : 1);
  }, 0), [filas, seleccion]);

  const lineasSalida = useMemo(() => (paso === 3 ? construirLineas() : []), [paso, filas, seleccion, cuentaBanco, comprobante, numInicial]);
  const movimientosSalida = useMemo(() =>
    new Set(lineasSalida.map(l => `${l.cod_comprob}|${l.num_comprob}`)).size, [lineasSalida]);

  // Cualquier cambio en las líneas invalida la verificación anterior.
  useEffect(() => {
    setResultado(null);
    setVerificado(false);
  }, [lineasSalida]);

  const descargarCSV = () => {
    const enc = ['CodComprob', 'NumComprob', 'ItemComprob', 'Cuenta', 'DocRef', 'Observacion',
      'Cedula', 'CentroCosto', 'DocSoporte', 'VrDebitos', 'VrCreditos', 'Fecha'];
    const csv = [enc.join(',')];
    lineasSalida.forEach(l => {
      csv.push([l.cod_comprob, l.num_comprob, l.item_comprob, l.cuenta,
        `"${l.doc_ref.replace(/"/g, '""')}"`,
        `"${l.observacion.replace(/"/g, '""')}"`,
        l.cedula || '', l.centro_costo || '',
        `"${l.doc_soporte.replace(/"/g, '""')}"`,
        l.vr_debitos, l.vr_creditos, l.fecha].join(','));
    });
    const blob = new Blob(["\uFEFF" + csv.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'extracto_movicont.csv' });
    a.click();
  };

  // Guarda el estado actual y renueva el bloqueo antes de exportar.
  // Reutiliza guardarAhora para actualizar también el indicador de guardado.
  const sincronizarBorrador = () =>
    guardarAhora({ lanzarError: true, reintento: true });

  const avisarBloqueo = (err) => {
    if (err.response?.status === 409) {
      const por = err.response.data?.bloqueado_por || 'otro usuario';
      setBloqueadoPor(por);
      toast.error(`El extracto ya está en curso por ${por}.`);
      return true;
    }
    return false;
  };

  const verificar = async () => {
    if (!lineasSalida.length) { toast.error('No hay líneas para verificar'); return; }
    if (!cuentaBanco) { toast.error('Seleccione la cuenta contable del banco'); return; }
    if (!periodo) { toast.error('No se pudo detectar el periodo del extracto'); return; }
    setVerificando(true);
    try {
      await sincronizarBorrador();
      const r = await exportarBorrador({
        cuenta_banco: cuentaBanco, periodo, registros: lineasSalida, simular: true,
      });
      setResultado(r.data);
      setVerificado(!r.data.errores.length);
      if (r.data.errores.length) {
        toast.error(`${r.data.errores.length} línea(s) con error. Corrija antes de importar.`);
      } else {
        toast.success(`Verificación correcta: ${r.data.creados} por crear, ${r.data.omitidos} ya existen.`);
      }
    } catch (err) {
      setResultado(null);
      setVerificado(false);
      if (!avisarBloqueo(err)) {
        toast.error(err.response?.data?.detail || 'Error al verificar');
      }
    } finally { setVerificando(false); }
  };

  const importar = async () => {
    guardarAprendizaje();
    if (!comprobante) { toast.error('Seleccione el comprobante'); return; }
    if (!cuentaBanco) { toast.error('Seleccione la cuenta contable del banco'); return; }
    if (!periodo) { toast.error('No se pudo detectar el periodo del extracto'); return; }
    if (!verificado) { toast.error('Verifique la salida antes de importar'); return; }
    setCargando(true);
    try {
      await sincronizarBorrador();
      const r = await exportarBorrador({
        cuenta_banco: cuentaBanco, periodo, registros: lineasSalida, simular: false,
      });
      setResultado(r.data);
      setVerificado(false);
      toast.success(`${r.data.creados} creado(s), ${r.data.actualizados} actualizado(s), ${r.data.omitidos} omitido(s)`);
      if (r.data.errores.length) {
        toast.error(`${r.data.errores.length} con error`);
      } else {
        // El servidor deja el borrador como histórico (importado): no se borra.
        borradorFinalizado.current = true;
        setCambiosSinGuardar(false);
        cambiosRef.current = false;
        setErrorGuardado('');
        intentosRef.current = 0;
        if (reintentoRef.current) {
          clearTimeout(reintentoRef.current);
          reintentoRef.current = null;
        }
        setBorradoresPendientes(x => x.filter(d => d.id !== borradorId));
        setGuardadoEn(null);
        setBloqueadoPor('');
      }
    } catch (err) {
      const data = err.response?.data;
      if (avisarBloqueo(err)) {
        setVerificado(false);
      } else if (data && Array.isArray(data.errores)) {
        setResultado(data);
        setVerificado(false);
        toast.error(`${data.errores.length} con error`);
      } else {
        toast.error(data?.detail || 'Error al importar');
      }
    } finally { setCargando(false); }
  };

  const limpiarTrabajo = () => {
    setPaso(1); setFilas([]); setHeaders([]); setMapeo({});
    setSeleccion([]); setNombresExtra([]);
    limpiarFiltros();
    setErrorGuardado('');
    setCambiosSinGuardar(false);
    cambiosRef.current = false;
    intentosRef.current = 0;
    if (reintentoRef.current) {
      clearTimeout(reintentoRef.current);
      reintentoRef.current = null;
    }
  };

  const descartarBorrador = async () => {
    if (!window.confirm('¿Eliminar definitivamente el borrador? Se perderán los movimientos y el avance de esta importación.')) return;
    // Se marca antes de borrar para que el flush al salir no lo recree.
    borradorFinalizado.current = true;
    try {
      if (borradorId) {
        await deleteBorrador(borradorId);
        setBorradoresPendientes(x => x.filter(d => d.id !== borradorId));
      }
      limpiarTrabajo();
      setBorradorId(null); setGuardadoEn(null); setPeriodo(''); setBloqueadoPor('');
      toast.success('Borrador eliminado');
    } catch {
      borradorFinalizado.current = false;
      toast.error('No se pudo eliminar el borrador');
    }
  };

  const terceroNombre = (ced) => terceros.find(t => t.cedula === ced)?.nombre_completo || '';

  const alternarOrden = (campo) =>
    setOrden(o => o.campo === campo ? { campo, dir: -o.dir } : { campo, dir: -1 });

  // Índices de filas filtradas y ordenadas, sin romper la correspondencia con
  // `seleccion`, que va por índice. Las partes de un movimiento dividido se
  // mantienen juntas y en orden.
  const indicesOrdenados = useMemo(() => {
    const qDesc = normalizarTexto(filtroDescripcion);
    const qTercero = normalizarTexto(filtroTercero);
    const qCuenta = normalizarTexto(filtroCuenta);
    const qCentro = normalizarTexto(filtroCentroCosto);
    const desde = filtroMontoDesde !== '' ? Number(filtroMontoDesde) : null;
    const hasta = filtroMontoHasta !== '' ? Number(filtroMontoHasta) : null;
    const hayRango = Number.isFinite(desde) || Number.isFinite(hasta);
    const arr = filas
      .map((_, i) => i)
      .filter(i => {
        const f = filas[i];
        if (!f || Array.isArray(f)) return false;
        const s = seleccion[i] || {};

        // Estado de gestión: los 3 checkboxes marcados.
        if (f.tipo) {
          const gestionado = !!(s.terceroOk && s.cuentaOk && s.centroCostoOk);
          if (filtroGestion === 'gestionados' && !gestionado) return false;
          if (filtroGestion === 'no_gestionados' && gestionado) return false;
        } else if (filtroGestion === 'gestionados') {
          return false;
        }

        if (qDesc && !normalizarTexto(f.descripcion).includes(qDesc)) return false;

        if (qTercero) {
          const nombre = terceros.find(t => t.cedula === s.tercero)?.nombre_completo || '';
          if (!normalizarTexto(`${s.tercero || ''} ${nombre}`).includes(qTercero)) return false;
        }
        if (qCuenta) {
          const desc = cuentas.find(c => c.codigo === s.cuenta)?.descripcion || '';
          if (!normalizarTexto(`${s.cuenta || ''} ${desc}`).includes(qCuenta)) return false;
        }
        if (qCentro) {
          const desc = centros.find(c => c.codigo === s.centroCosto)?.descripcion || '';
          if (!normalizarTexto(`${s.centroCosto || ''} ${desc}`).includes(qCentro)) return false;
        }

        if (hayRango) {
          if (!f.tipo) return false;
          const monto = Number(f.monto) || 0;
          if (desde != null && monto < desde) return false;
          if (hasta != null && monto > hasta) return false;
        }
        return true;
      });
    const grupoDe = (i) => filas[i]?.grupo || `g${i}`;
    const grupos = new Map();
    arr.forEach(i => {
      const g = grupoDe(i);
      if (!grupos.has(g)) grupos.set(g, []);
      grupos.get(g).push(i);
    });
    const lista = [...grupos.values()];
    if (!orden.campo) return lista.flat();
    const dir = orden.dir;
    const nombre = (ced) => (terceros.find(t => t.cedula === ced)?.nombre_completo || ced || '').toLowerCase();
    const clave = (i) => {
      const f = filas[i], s = seleccion[i] || {};
      switch (orden.campo) {
        case 'monto': {
          // Se ordena por el total del movimiento original, no por cada parte.
          const total = f.grupoTotal != null ? f.grupoTotal : f.monto;
          return f.tipo === 'D' ? -total : total;
        }
        case 'tercero':   return nombre(s.tercero);
        case 'cuenta':    return s.cuenta || '';
        case 'centroCosto': return s.centroCosto || '';
        case 'nrotrans':  return parseInt(f.numero_transaccion, 10) || 0;
        default:          return 0;
      }
    };
    lista.sort((ga, gb) => {
      const ka = clave(ga[0]), kb = clave(gb[0]);
      const cmp = (typeof ka === 'number' && typeof kb === 'number')
        ? ka - kb : String(ka).localeCompare(String(kb));
      return cmp * dir;
    });
    return lista.flat();
  }, [filas, seleccion, orden, terceros, cuentas, centros,
      filtroDescripcion, filtroTercero, filtroCuenta, filtroCentroCosto,
      filtroMontoDesde, filtroMontoHasta, filtroGestion]);

  const hayFiltros = !!(
    filtroDescripcion.trim() || filtroTercero.trim() || filtroCuenta.trim()
    || filtroCentroCosto.trim() || filtroMontoDesde !== '' || filtroMontoHasta !== ''
    || filtroGestion !== 'todos'
  );

  const flechaOrden = (campo) =>
    orden.campo === campo ? (orden.dir === -1 ? ' ↓' : ' ↑') : '';

  // Conteos de los checkboxes "gestionado" sobre la lista visible.
  const resumenVisibles = useMemo(() => {
    const campos = ['tercero', 'cuenta', 'centroCosto'];
    const r = {};
    campos.forEach(c => { r[c] = { total: 0, marcados: 0 }; });
    indicesOrdenados.forEach(i => {
      const s = seleccion[i] || {};
      campos.forEach(c => {
        r[c].total += 1;
        if (s[`${c}Ok`]) r[c].marcados += 1;
      });
    });
    return r;
  }, [indicesOrdenados, seleccion]);

  // Marca/desmarca el checkbox "gestionado" de todas las filas visibles.
  const marcarVisibles = (campo, valor) => {
    const objetivo = campo === 'centroCosto' ? 'centroCostoOk' : `${campo}Ok`;
    const visibles = new Set(indicesOrdenados);
    setSeleccion(prev => prev.map((s, i) =>
      visibles.has(i) ? { ...s, [objetivo]: valor } : s));
  };

  // Ctrl+D: copia el valor de la celda activa hacia abajo en la misma columna
  // (solo Tercero, Cuenta y Centro de Costo), sobre la lista visible.
  const rellenarAbajo = () => {
    const activo = document.activeElement;
    const campo = activo?.dataset?.campo;
    const tr = activo?.closest('tr');
    if (!campo || !tr || !['tercero', 'cuenta', 'centroCosto'].includes(campo)) return;
    const idxActual = Number(tr.dataset.idx);
    const pos = indicesOrdenados.indexOf(idxActual);
    if (pos < 0) return;
    const valor = (seleccion[idxActual] || {})[campo] ?? '';
    const destino = indicesOrdenados.slice(pos + 1).filter(i => {
      const f = filas[i];
      return f && !Array.isArray(f) && f.tipo;
    });
    if (!destino.length) {
      toast.info('No hay filas debajo para copiar');
      return;
    }
    const conjunto = new Set(destino);
    const ok = campo === 'centroCosto' ? 'centroCostoOk' : `${campo}Ok`;
    const marcado = String(valor).trim() !== '';
    setSeleccion(prev => prev.map((s, i) =>
      conjunto.has(i) ? { ...s, [campo]: valor, [ok]: marcado } : s));
    toast.success(`Copiado a ${destino.length} fila${destino.length !== 1 ? 's' : ''}`);
  };

  // ── Partición de movimientos (resto automático) ────────────────────────────
  // Cada movimiento original es un grupo. La última parte del grupo es el
  // "resto": se recalcula para que la suma de las partes siempre equivalga al
  // total original. Editar una parte fija ajusta el resto; editar el resto (o
  // una fila sin dividir) lo divide y agrega un concepto.
  const gruposInfo = useMemo(() => {
    const map = new Map();
    filas.forEach((f, i) => {
      if (!f || Array.isArray(f) || !f.tipo) return;
      const g = f.grupo || `g${i}`;
      if (!map.has(g)) map.set(g, []);
      map.get(g).push(i);
    });
    return map;
  }, [filas]);

  const hermanosDe = (i) => {
    const f = filas[i];
    if (!f || !f.tipo) return [];
    return gruposInfo.get(f.grupo || `g${i}`) || [];
  };

  const redondear = (n) => Math.round((Number(n) || 0) * 100) / 100;

  const cambiarMonto = (i, nuevo) => {
    const f = filas[i];
    if (!f || !f.tipo) return;
    const grupo = f.grupo || `g${i}`;
    const montoActual = redondear(f.monto);
    const total = f.grupoTotal != null ? redondear(f.grupoTotal) : montoActual;
    const valor = redondear(nuevo);

    if (Math.abs(valor - montoActual) < 0.005) return;   // sin cambio

    const hermanos = hermanosDe(i);
    const esResto = hermanos.length > 0 && hermanos[hermanos.length - 1] === i;

    // Caso 1: fila sin dividir, o edición del "resto" → dividir (nuevo concepto).
    if (hermanos.length <= 1 || esResto) {
      if (valor <= 0 || valor >= montoActual) {
        toast.error(`El monto debe ser mayor que 0 y menor que ${formatMoney(montoActual)}`);
        return;
      }
      const resto = redondear(montoActual - valor);
      const original = { ...f, monto: valor, grupo, grupoTotal: total, dividido: true };
      const nueva = { ...f, monto: resto, grupo, grupoTotal: total, dividido: true };
      const selNueva = { ...(seleccion[i] || {}) };
      setFilas(prev => { const c = [...prev]; c[i] = original; c.splice(i + 1, 0, nueva); return c; });
      setSeleccion(prev => { const c = [...prev]; c.splice(i + 1, 0, selNueva); return c; });
      toast.success(`Línea dividida: ${formatMoney(valor)} + ${formatMoney(resto)} — total ${formatMoney(total)}`);
      return;
    }

    // Caso 2: edición de una parte fija → el resto absorbe la diferencia.
    const restoIdx = hermanos[hermanos.length - 1];
    const restoMonto = redondear(filas[restoIdx].monto);
    const nuevoResto = redondear(restoMonto - (valor - montoActual));
    if (valor <= 0) { toast.error('El monto debe ser mayor que 0'); return; }
    if (nuevoResto <= 0) {
      toast.error(`El resto quedaría en ${formatMoney(nuevoResto)}. Máximo para esta parte: ${formatMoney(montoActual + restoMonto)}.`);
      return;
    }
    setFilas(prev => prev.map((x, idx) => {
      if (idx === i) return { ...x, monto: valor, grupo, grupoTotal: total, dividido: true };
      if (idx === restoIdx) return { ...x, monto: nuevoResto, grupo, grupoTotal: total, dividido: true };
      return x;
    }));
    toast.success(`Parte ajustada a ${formatMoney(valor)} — resto ${formatMoney(nuevoResto)}`);
  };

  // Elimina una parte y reintegra su valor al resto. Si queda una sola parte,
  // se restaura la transacción original.
  const quitarParte = (i) => {
    const f = filas[i];
    if (!f || !f.tipo) return;
    const grupo = f.grupo || `g${i}`;
    const hermanos = hermanosDe(i);
    if (hermanos.length <= 1) return;
    const total = f.grupoTotal != null ? redondear(f.grupoTotal) : redondear(f.monto);
    const montoBorrado = redondear(f.monto);
    const nuevoUltimo = hermanos.filter(x => x !== i).pop();
    const quedaUno = hermanos.length === 2;

    setFilas(prev => prev
      .map((x, idx) => {
        if (idx === i) return null;
        if (idx === nuevoUltimo) {
          return { ...x, monto: quedaUno ? total : redondear(x.monto + montoBorrado),
                   grupo, grupoTotal: total, dividido: !quedaUno };
        }
        return x;
      })
      .filter(x => x !== null));
    setSeleccion(prev => prev.filter((_, idx) => idx !== i));
    toast.success(quedaUno
      ? 'Concepto eliminado — se restauró la transacción original'
      : 'Concepto eliminado y reintegrado al resto');
  };

  // Colapsa todas las partes de un grupo en la transacción original.
  const deshacerDivision = (i) => {
    const f = filas[i];
    if (!f || !f.tipo) return;
    const grupo = f.grupo || `g${i}`;
    const hermanos = hermanosDe(i);
    if (hermanos.length <= 1) return;
    const total = f.grupoTotal != null ? redondear(f.grupoTotal) : redondear(f.monto);
    const conservar = hermanos[0];
    const eliminar = new Set(hermanos.slice(1));
    setFilas(prev => prev
      .map((x, idx) => {
        if (idx === conservar) return { ...x, monto: total, grupo, grupoTotal: total, dividido: false };
        if (eliminar.has(idx)) return null;
        return x;
      })
      .filter(x => x !== null));
    setSeleccion(prev => prev.filter((_, idx) => !eliminar.has(idx)));
    toast.success('División deshecha — se restauró el movimiento original');
  };

  // Cantidad de movimientos originales (los divididos cuentan como uno).
  const totalMovimientos = useMemo(() => {
    const grupos = new Set();
    filas.forEach((f, i) => {
      if (f && !Array.isArray(f) && f.tipo) grupos.add(f.grupo || `g${i}`);
    });
    return grupos.size;
  }, [filas]);

  return (
    <div className="card border-0 shadow-sm">
      <div className="card-header bg-white d-flex justify-content-between align-items-center flex-wrap gap-2">
        <div className="d-flex align-items-center gap-2 flex-grow-1" style={{ minWidth: 0 }}>
          <span className="fw-semibold text-nowrap">
            <i className="bi bi-bank me-2 text-success"></i>Importar Extracto Bancario
            {periodo && (
              <span className="badge bg-light text-dark border ms-2 fw-normal" title="Periodo detectado (fecha menor del extracto)">
                <i className="bi bi-calendar3 me-1"></i>{periodo}
              </span>
            )}
            {filas.length > 0 && (
              <span className="text-muted fw-normal ms-2">
                — {totalMovimientos} movimiento{totalMovimientos !== 1 ? 's' : ''}
                {filas.length > totalMovimientos && ` (${filas.length} líneas)`}
              </span>
            )}
          </span>
          {paso === 2 && filas.length > 0 && (
            <div className="d-flex align-items-center gap-2">
              <select className="form-select form-select-sm" style={{ width: 'auto' }}
                value={filtroGestion} aria-label="Filtrar por estado de gestión"
                title="Filtrar por estado de gestión"
                onChange={e => setFiltroGestion(e.target.value)}>
                <option value="todos">Todos</option>
                <option value="gestionados">Gestionados</option>
                <option value="no_gestionados">No gestionados</option>
              </select>
              {hayFiltros && (
                <span className="text-muted small text-nowrap">
                  {indicesOrdenados.length} de {filas.length}
                </span>
              )}
            </div>
          )}
        </div>
        <div className="d-flex align-items-center gap-2">
          {(filas.length > 0 || paso > 1) && (
            <>
              {guardando && !errorGuardado && (
                <span className="badge bg-secondary-subtle text-secondary border border-secondary-subtle fw-normal"
                  title="Guardando el avance en la base de datos">
                  <span className="spinner-border spinner-border-sm me-1" role="status"
                    style={{ width: '0.7rem', height: '0.7rem' }}></span>
                  Guardando…
                </span>
              )}
              {!guardando && errorGuardado && (
                <button className="btn btn-outline-danger btn-sm" onClick={() => guardarAhora()}
                  title={`No se pudo guardar: ${errorGuardado}. Haga clic para reintentar.`}>
                  <i className="bi bi-cloud-slash me-1"></i>Reintentar guardado
                </button>
              )}
              {!guardando && !errorGuardado && cambiosSinGuardar && (
                <button className="btn btn-outline-warning btn-sm" onClick={() => guardarAhora()}
                  title="Hay cambios sin guardar. Haga clic para guardarlos ahora.">
                  <i className="bi bi-cloud-arrow-up me-1"></i>Guardado pendiente
                </button>
              )}
              {!guardando && !errorGuardado && !cambiosSinGuardar && guardadoEn && (
                <span className="badge bg-success-subtle text-success border border-success-subtle fw-normal"
                  title="El avance se guarda automáticamente en la base de datos">
                  <i className="bi bi-cloud-check me-1"></i>
                  Guardado en la base de datos {new Date(guardadoEn).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </>
          )}
          {(filas.length > 0 || paso > 1) && (
            <button className="btn btn-outline-danger btn-sm" onClick={descartarBorrador}
              title="Eliminar definitivamente el borrador y empezar de cero">
              <i className="bi bi-trash me-1"></i>Descartar borrador
            </button>
          )}
          <button className="btn btn-outline-success btn-sm" onClick={abrirBorradores}
            title="Ver importaciones guardadas en la base de datos">
            <i className="bi bi-folder2-open me-1"></i>Borradores
            {borradoresPendientes.length > 0 && (
              <span className="badge bg-success ms-1">{borradoresPendientes.length}</span>
            )}
          </button>
          <button className="btn btn-outline-primary btn-sm" onClick={() => setMostrarReglas(true)}
            title="Crear reglas y aplicarlas a los movimientos sin gestionar">
            <i className="bi bi-tags me-1"></i>Reglas
          </button>
          <button className="btn btn-outline-secondary btn-sm" onClick={() => cargarCatalogos(true)}>
            <i className="bi bi-arrow-clockwise me-1"></i>Recargar catálogos
          </button>
        </div>
      </div>

      <div className="card-body">
        {/* Aviso de bloqueo: otro usuario tiene el extracto en curso */}
        {bloqueadoPor && (
          <div className="alert alert-warning border-0 d-flex align-items-start gap-2">
            <i className="bi bi-lock-fill mt-1"></i>
            <div>
              <div className="fw-semibold">Extracto en curso por otro usuario</div>
              <div className="small">
                El periodo <strong>{periodo || '(sin detectar)'}</strong> está siendo gestionado por
                {' '}<strong>{bloqueadoPor}</strong>. Puede consultar el trabajo, pero no exportar
                hasta que lo libere o expire el bloqueo.
              </div>
            </div>
          </div>
        )}

        {/* Datalist de cuentas (para "Cuenta contable del banco" del paso 1) */}
        <datalist id="b-cuentas">
          {cuentas.map(c => <option key={c.codigo} value={c.codigo}>{c.descripcion}</option>)}
        </datalist>

        {/* ── PASO 1: carga + contexto + mapeo ── */}
        {paso === 1 && (
          <div>
            <div className="alert alert-info border-0 mb-3">
              <i className="bi bi-info-circle me-2"></i>
              Suba el CSV o Excel del banco. Las columnas se detectan por el nombre del encabezado
              y puede corregir el mapeo manualmente. El periodo se toma de la fecha menor del extracto.
            </div>

            <div className="row g-3 mb-3">
              <div className="col-md-3">
                <label className="form-label small fw-semibold mb-1">Cuenta contable del banco</label>
                <input className="form-control form-control-sm" list="b-cuentas"
                  value={cuentaBanco}
                  placeholder="Código de cuenta"
                  onChange={e => setCuentaBanco(e.target.value)} />
                <div className="small text-muted">{cuentas.find(c => c.codigo === cuentaBanco)?.descripcion || ''}</div>
              </div>
              <div className="col-md-3">
                <label className="form-label small fw-semibold mb-1">Periodo (AAAA-MM)</label>
                <input className="form-control form-control-sm" value={periodo}
                  placeholder="Se detecta del archivo"
                  onChange={e => setPeriodo(e.target.value)} />
                <div className="small text-muted">Fecha menor del extracto</div>
              </div>
              <div className="col-md-3">
                <label className="form-label small fw-semibold mb-1">Comprobante contable</label>
                <select className="form-select form-select-sm" value={comprobante}
                  onChange={e => setComprobante(e.target.value)}>
                  <option value="">Seleccionar...</option>
                  {comprobantes.map(c => (
                    <option key={c.codigo} value={c.codigo}>{c.codigo} — {c.descripcion}</option>
                  ))}
                </select>
              </div>
              <div className="col-md-3">
                <label className="form-label small fw-semibold mb-1">Archivo</label>
                <div className="border rounded p-2 text-center" style={{ borderStyle: 'dashed', cursor: 'pointer' }}
                  onClick={() => fileRef.current?.click()}>
                  <i className="bi bi-cloud-upload text-success me-1"></i>
                  <span className="small">CSV o Excel (.xlsx)</span>
                  <input type="file" ref={fileRef} accept=".csv,.txt,.tsv,.xlsx,.xls"
                    className="d-none" onChange={onFileChange} />
                </div>
              </div>
            </div>

            {headers.length > 0 && (
              <div className="card bg-light border-0 mb-3">
                <div className="card-body py-2">
                  <div className="fw-semibold small mb-2">Mapeo de columnas (detectado)</div>
                  <div className="row g-2">
                    {CAMPOS.map(c => (
                      <div key={c.id} className="col-md-3">
                        <label className="form-label small mb-1">{c.label}</label>
                        <select className="form-select form-select-sm"
                          value={mapeo[c.id] ?? ''}
                          onChange={e => setMapeo(m => ({ ...m, [c.id]: e.target.value === '' ? null : Number(e.target.value) }))}>
                          <option value="">(ninguna)</option>
                          {headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                        </select>
                      </div>
                    ))}
                  </div>
                  {!mapeoCompleto && (
                    <div className="text-danger small mt-2">
                      <i className="bi bi-exclamation-triangle me-1"></i>
                      Se requiere al menos Fecha, Descripción y una columna de Débito o Crédito.
                    </div>
                  )}
                  {nombresExtra.length > 0 && (
                    <div className="text-muted small mt-2">
                      <i className="bi bi-files me-1"></i>
                      Columnas extra (solo de apoyo, no se importan): {nombresExtra.join(', ')}
                    </div>
                  )}
                </div>
              </div>
            )}

            {headers.length > 0 && (
              <div className="d-flex justify-content-end gap-2">
                <button className="btn btn-primary px-4" onClick={analizar} disabled={cargando || !mapeoCompleto}>
                  {cargando ? <><span className="spinner-border spinner-border-sm me-1"></span>Analizando...</>
                    : <><i className="bi bi-stars me-1"></i>Analizar y emparejar terceros</>}
                </button>
              </div>
            )}

          </div>
        )}

        {/* ── PASO 2: wizard ── */}
        {paso === 2 && (
          <div>
            <div className="table-responsive" style={{ maxHeight: '60vh' }}>
              <table className="table table-sm table-hover mb-0 align-top">
                <thead className="table-dark sticky-top">
                  <tr>
                    <th>Fecha</th>
                    <th style={{ minWidth: 240 }}>
                      <div className="mb-1">
                        <input type="search" className="form-control form-control-sm"
                          placeholder="Filtrar descripción..."
                          aria-label="Filtrar por descripción"
                          value={filtroDescripcion}
                          onChange={e => setFiltroDescripcion(e.target.value)} />
                      </div>
                      <span>Descripción</span>
                    </th>
                    <th className="text-end" style={{ cursor: 'pointer' }} title="Ordenar por número de transacción"
                      onClick={() => alternarOrden('nrotrans')}>Nº{flechaOrden('nrotrans')}</th>
                    <th className="text-end" style={{ cursor: 'pointer', minWidth: 190 }} title="Ordenar por monto"
                      onClick={() => alternarOrden('monto')}>
                      <div className="d-flex gap-1 mb-1" onClick={e => e.stopPropagation()}>
                        <input type="number" className="form-control form-control-sm" style={{ minWidth: 0 }}
                          placeholder="Desde" aria-label="Monto desde"
                          value={filtroMontoDesde}
                          onChange={e => setFiltroMontoDesde(e.target.value)} />
                        <input type="number" className="form-control form-control-sm" style={{ minWidth: 0 }}
                          placeholder="Hasta" aria-label="Monto hasta"
                          value={filtroMontoHasta}
                          onChange={e => setFiltroMontoHasta(e.target.value)} />
                      </div>
                      <span>Monto{flechaOrden('monto')}</span>
                    </th>
                    <th style={{ cursor: 'pointer', minWidth: 230 }} title="Ordenar por tercero"
                      onClick={() => alternarOrden('tercero')}>
                      <div className="mb-1" onClick={e => e.stopPropagation()}>
                        <input type="search" className="form-control form-control-sm"
                          placeholder="Filtrar tercero..."
                          aria-label="Filtrar por tercero"
                          value={filtroTercero}
                          onChange={e => setFiltroTercero(e.target.value)} />
                      </div>
                      <div className="d-flex align-items-center gap-1">
                        <span onClick={e => e.stopPropagation()}>
                          <CheckTodos total={resumenVisibles.tercero.total}
                            marcados={resumenVisibles.tercero.marcados}
                            onChange={v => marcarVisibles('tercero', v)}
                            titulo="Marcar todos los terceros visibles" />
                        </span>
                        <span>Tercero{flechaOrden('tercero')}</span>
                      </div>
                    </th>
                    <th style={{ cursor: 'pointer', minWidth: 200 }} title="Ordenar por cuenta"
                      onClick={() => alternarOrden('cuenta')}>
                      <div className="mb-1" onClick={e => e.stopPropagation()}>
                        <input type="search" className="form-control form-control-sm"
                          placeholder="Filtrar cuenta..."
                          aria-label="Filtrar por cuenta"
                          value={filtroCuenta}
                          onChange={e => setFiltroCuenta(e.target.value)} />
                      </div>
                      <div className="d-flex align-items-center gap-1">
                        <span onClick={e => e.stopPropagation()}>
                          <CheckTodos total={resumenVisibles.cuenta.total}
                            marcados={resumenVisibles.cuenta.marcados}
                            onChange={v => marcarVisibles('cuenta', v)}
                            titulo="Marcar todas las cuentas visibles" />
                        </span>
                        <span>Cuenta{flechaOrden('cuenta')}</span>
                      </div>
                    </th>
                    <th style={{ cursor: 'pointer', minWidth: 170 }} title="Ordenar por c. costo"
                      onClick={() => alternarOrden('centroCosto')}>
                      <div className="mb-1" onClick={e => e.stopPropagation()}>
                        <input type="search" className="form-control form-control-sm"
                          placeholder="Filtrar c. costo..."
                          aria-label="Filtrar por centro de costo"
                          value={filtroCentroCosto}
                          onChange={e => setFiltroCentroCosto(e.target.value)} />
                      </div>
                      <div className="d-flex align-items-center gap-1">
                        <span onClick={e => e.stopPropagation()}>
                          <CheckTodos total={resumenVisibles.centroCosto.total}
                            marcados={resumenVisibles.centroCosto.marcados}
                            onChange={v => marcarVisibles('centroCosto', v)}
                            titulo="Marcar todos los centros de costo visibles" />
                        </span>
                        <span>C. Costo{flechaOrden('centroCosto')}</span>
                      </div>
                    </th>
                    <th className="text-center">Recordar</th>
                  </tr>
                </thead>
                <tbody>
                  {indicesOrdenados.map(i => {
                    const f = filas[i];
                    const s = seleccion[i] || {};
                    const hermanos = gruposInfo.get(f.grupo || `g${i}`) || [];
                    const dividido = hermanos.length > 1;
                    const esResto = dividido && hermanos[hermanos.length - 1] === i;
                    const infoExtra = Object.entries(f.extra)
                      .map(([k, v]) => `${k}: ${v}`)
                      .filter(Boolean).join('\n');
                    return (
                      <tr key={i} data-idx={i} className={!f.tipo ? 'table-light text-muted' : ''}>
                        <td className="small text-nowrap">{f.fecha}</td>
                        <td className="small" title={infoExtra}>
                          <DescripcionEditable
                            valor={f.descripcion}
                            referencia={f.referencia}
                            infoExtra={infoExtra}
                            editada={f.descripcion !== f.descOriginal}
                            onCommit={(v) => setDescripcion(i, v)} />
                        </td>
                        <td className="small text-end text-nowrap">{f.numero_transaccion}</td>
                        <td className="small text-end" style={{ minWidth: 200 }}>
                          {f.tipo ? (
                            <>
                              <div className="d-flex align-items-center justify-content-end gap-1">
                                {dividido && (
                                  <button type="button" className="btn btn-sm p-0 text-danger"
                                    title="Quitar concepto (su valor vuelve al resto)"
                                    onClick={() => quitarParte(i)}>
                                    <i className="bi bi-x-circle"></i>
                                  </button>
                                )}
                                <MontoEditable valor={f.monto} tipo={f.tipo}
                                  title={dividido && !esResto
                                    ? 'Editar monto: esta parte se ajusta y el resto se recalcula'
                                    : 'Editar monto: al salir se divide este renglón (agrega un concepto)'}
                                  onCommit={(v) => cambiarMonto(i, v)} />
                              </div>
                              {dividido && (
                                <div className="d-flex align-items-center justify-content-end gap-1 text-muted" style={{ fontSize: 10 }}>
                                  {esResto && <span className="badge bg-secondary-subtle text-secondary">resto</span>}
                                  <span>total {formatMoney(f.grupoTotal)}</span>
                                  {esResto && (
                                    <button type="button" className="btn btn-link btn-sm p-0 ms-1"
                                      title="Deshacer división (restaurar el movimiento original)"
                                      onClick={() => deshacerDivision(i)}>
                                      <i className="bi bi-arrow-counterclockwise"></i> Deshacer
                                    </button>
                                  )}
                                </div>
                              )}
                            </>
                          ) : '—'}
                        </td>
                        <td style={{ minWidth: 220 }}>
                          <div className="d-flex align-items-center gap-1">
                            <input type="checkbox" className="form-check-input flex-shrink-0 mt-0"
                              title="Tercero gestionado"
                              checked={!!s.terceroOk}
                              onChange={e => setSel(i, 'terceroOk', e.target.checked)} />
                            <Autocompletar
                              campo="tercero"
                              value={s.tercero}
                              onChange={(v) => setSel(i, 'tercero', v)}
                              options={opcionesTerceros}
                              placeholder="Cédula"
                              onNavegarFila={navegarFila}
                              onAvanzar={avanzarCampo}
                              onRellenarAbajo={rellenarAbajo}
                              onSalir={() => marcarGestionado(i, 'tercero')} />
                          </div>
                          <div className="small text-muted">{terceroNombre(s.tercero)}</div>
                        </td>
                        <td style={{ minWidth: 190 }}>
                          <div className="d-flex align-items-center gap-1">
                            <input type="checkbox" className="form-check-input flex-shrink-0 mt-0"
                              title="Cuenta gestionada"
                              checked={!!s.cuentaOk}
                              onChange={e => setSel(i, 'cuentaOk', e.target.checked)} />
                            <Autocompletar
                              campo="cuenta"
                              value={s.cuenta}
                              onChange={(v) => setSel(i, 'cuenta', v)}
                              options={opcionesCuentas}
                              placeholder="Cuenta"
                              onNavegarFila={navegarFila}
                              onAvanzar={avanzarCampo}
                              onRellenarAbajo={rellenarAbajo}
                              onSalir={() => marcarGestionado(i, 'cuenta')} />
                          </div>
                          <div className="small text-muted">
                            {f.tipo === 'D'
                              ? <span className="badge bg-danger-subtle text-danger me-1" style={{ fontSize: 10 }}>Sugerido: Gasto (5)</span>
                              : f.tipo === 'C'
                                ? <span className="badge bg-success-subtle text-success me-1" style={{ fontSize: 10 }}>Sugerido: Ingreso (4)</span>
                                : null}
                            {cuentas.find(c => c.codigo === s.cuenta)?.descripcion || ''}
                          </div>
                        </td>
                        <td style={{ minWidth: 150 }}>
                          <div className="d-flex align-items-center gap-1">
                            <input type="checkbox" className="form-check-input flex-shrink-0 mt-0"
                              title="Centro de costo gestionado"
                              checked={!!s.centroCostoOk}
                              onChange={e => setSel(i, 'centroCostoOk', e.target.checked)} />
                            <Autocompletar
                              campo="centroCosto"
                              value={s.centroCosto}
                              onChange={(v) => setSel(i, 'centroCosto', v)}
                              options={opcionesCentros}
                              placeholder="C. Costo"
                              onNavegarFila={navegarFila}
                              onAvanzar={avanzarCampo}
                              onRellenarAbajo={rellenarAbajo}
                              onSalir={() => marcarGestionado(i, 'centroCosto')} />
                          </div>
                          <div className="small text-muted">
                            {centros.find(c => c.codigo === s.centroCosto)?.descripcion || ''}
                          </div>
                          {f.codepostal && (
                            <div className="text-muted" style={{ fontSize: 10 }}>
                              <i className="bi bi-geo-alt me-1"></i>{f.codepostal}
                            </div>
                          )}
                        </td>
                        <td className="text-center">
                          <input type="checkbox" className="form-check-input"
                            data-campo="recordar"
                            checked={!!s.recordar}
                            onChange={e => setSel(i, 'recordar', e.target.checked)}
                            onKeyDown={navegarTeclado} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="text-muted small mt-2">
              <i className="bi bi-keyboard me-1"></i>
              <kbd>Enter</kbd> avanza al siguiente campo · <kbd>↑</kbd>/<kbd>↓</kbd> cambia de fila ·
              {' '}<kbd>Ctrl</kbd>+<kbd>D</kbd> copia el valor de Tercero, Cuenta o C. Costo hacia abajo en la lista visible.
              {' '}<kbd>Enter</kbd> al editar un monto: divide el renglón o ajusta la parte (el resto se recalcula).
            </div>

            <div className="d-flex justify-content-end mt-3">
              <button className="btn btn-success px-4" disabled={pendientes() > 0}
                onClick={() => { guardarAprendizaje(); setPaso(3); }}>
                <i className="bi bi-arrow-right me-1"></i>Generar salida ({pendientes() === 0 ? 'listo' : `${pendientes()} pendientes`})
              </button>
            </div>
          </div>
        )}

        {/* ── PASO 3: salida ── */}
        {paso === 3 && (
          <div>
            <div className="alert alert-success border-0 mb-3">
              <i className="bi bi-check2-circle me-2"></i>
              {lineasSalida.length} línea(s) generadas para {movimientosSalida} movimiento(s)
              {' '}en formato MoviCont (una línea de banco por movimiento).
            </div>

            <div className="table-responsive" style={{ maxHeight: '55vh' }}>
              <table className="table table-sm table-bordered mb-0">
                <thead className="table-dark sticky-top">
                  <tr>
                    <th>Comprob</th><th>Núm</th><th>Item</th><th>Cuenta</th><th>DocRef</th>
                    <th>Observación</th><th>Cédula</th><th>C. Costo</th><th>DocSoporte</th>
                    <th className="text-end">Débito</th><th className="text-end">Crédito</th><th>Fecha</th>
                  </tr>
                </thead>
                <tbody>
                  {lineasSalida.map((l, i) => (
                    <tr key={i}>
                      <td className="small"><code>{l.cod_comprob}</code></td>
                      <td className="small text-end">{l.num_comprob}</td>
                      <td className="small text-end">{l.item_comprob}</td>
                      <td className="small"><code>{l.cuenta}</code></td>
                      <td className="small">{l.doc_ref}</td>
                      <td className="small">{l.observacion}</td>
                      <td className="small">{l.cedula}</td>
                      <td className="small"><code>{l.centro_costo}</code></td>
                      <td className="small">{l.doc_soporte}</td>
                      <td className="small text-end">{l.vr_debitos ? formatMoney(l.vr_debitos) : ''}</td>
                      <td className="small text-end">{l.vr_creditos ? formatMoney(l.vr_creditos) : ''}</td>
                      <td className="small">{l.fecha}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {resultado && (
              <div className="mt-3">
                <div className="d-flex flex-wrap gap-2 mb-2">
                  <span className="badge bg-success">Se crearán: {resultado.creados}</span>
                  <span className="badge bg-secondary">Ya existen (se omiten): {resultado.omitidos}</span>
                  <span className={`badge ${resultado.errores.length ? 'bg-danger' : 'bg-success'}`}>
                    Con errores: {resultado.errores.length}
                  </span>
                </div>
                {resultado.errores.length > 0 ? (
                  <div className="alert alert-danger border-0 mb-0">
                    <div className="fw-semibold mb-2">
                      <i className="bi bi-x-octagon me-2"></i>
                      Corrija estas líneas y vuelva a verificar. No se importó nada.
                    </div>
                    <div className="table-responsive">
                      <table className="table table-sm bg-white mb-0 align-middle">
                        <thead className="table-light">
                          <tr>
                            <th>Fila</th><th>Comprob</th><th>Núm</th><th>Item</th>
                            <th>Cuenta</th><th>Observación</th><th>Motivo</th>
                          </tr>
                        </thead>
                        <tbody>
                          {resultado.errores.map((e, i) => {
                            const l = lineasSalida[(Number(e.fila) || 0) - 1] || {};
                            return (
                              <tr key={i}>
                                <td className="small">{e.fila}</td>
                                <td className="small"><code>{l.cod_comprob || e.referencia}</code></td>
                                <td className="small text-end">{l.num_comprob ?? ''}</td>
                                <td className="small text-end">{l.item_comprob ?? ''}</td>
                                <td className="small"><code>{l.cuenta || ''}</code></td>
                                <td className="small">{l.observacion || ''}</td>
                                <td className="small text-danger">{e.error}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : verificado ? (
                  <div className="alert alert-success border-0 mb-0">
                    <i className="bi bi-check2-circle me-2"></i>
                    Verificación correcta. Ya puede importar a MoviCont.
                  </div>
                ) : !resultado.simulado ? (
                  <div className="alert alert-success border-0 mb-0">
                    <i className="bi bi-check2-circle me-2"></i>
                    Importación completada: {resultado.creados} creado(s), {resultado.actualizados} actualizado(s), {resultado.omitidos} omitido(s).
                  </div>
                ) : null}
              </div>
            )}

            <div className="d-flex gap-2 mt-3 justify-content-end">
              <button className="btn btn-outline-secondary" onClick={() => setPaso(2)}>
                <i className="bi bi-arrow-left me-1"></i>Volver
              </button>
              <button className="btn btn-outline-primary" onClick={descargarCSV} disabled={!lineasSalida.length}>
                <i className="bi bi-download me-1"></i>Descargar CSV
              </button>
              <button className="btn btn-outline-success" onClick={verificar}
                disabled={verificando || cargando || !lineasSalida.length}>
                {verificando
                  ? <><span className="spinner-border spinner-border-sm me-1"></span>Verificando...</>
                  : <><i className="bi bi-shield-check me-1"></i>Verificar</>}
              </button>
              <button className="btn btn-success px-4" onClick={importar}
                disabled={cargando || verificando || !verificado || !lineasSalida.length}
                title={verificado ? '' : 'Verifique la salida antes de importar'}>
                {cargando ? <><span className="spinner-border spinner-border-sm me-1"></span>Importando...</>
                  : <><i className="bi bi-upload me-1"></i>Importar a MoviCont</>}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Ventana flotante: Reglas de clasificación ── */}
      {mostrarReglas && (
        <div className="position-fixed top-0 start-0 w-100 h-100 d-flex justify-content-center align-items-start"
          style={{ background: 'rgba(0,0,0,0.45)', zIndex: 1055, padding: '48px 16px', overflowY: 'auto' }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) setMostrarReglas(false); }}>
          <div className="bg-white rounded shadow" style={{ width: 'min(980px, 100%)' }}>
            <div className="d-flex justify-content-between align-items-center border-bottom px-3 py-2">
              <span className="fw-semibold">
                <i className="bi bi-tags me-2 text-primary"></i>Reglas de clasificación
              </span>
              <button className="btn btn-sm btn-outline-secondary" onClick={() => setMostrarReglas(false)}
                title="Cerrar">
                <i className="bi bi-x-lg"></i>
              </button>
            </div>

            <div className="p-3">
              <div className="alert alert-light border py-2 px-3 small mb-3">
                <i className="bi bi-info-circle me-1 text-primary"></i>
                Las <strong>palabras clave</strong> tienen preferencia: si alguna coincide, asignan
                el <strong>tercero</strong>, la <strong>cuenta</strong> y/o el <strong>centro de costo</strong>
                que defina la regla. Las reglas por tercero solo completan lo que falte, siempre
                sobre campos aún no marcados como gestionados.
                {paso >= 2 && <> Quedan <strong>{pendientesCuenta}</strong> cuentas por gestionar.</>}
              </div>

              <div className="d-flex align-items-center gap-2 mb-2">
                <span className="fw-semibold small">
                  {reglaEditando ? 'Editar regla' : 'Nueva regla'}
                </span>
                {reglaEditando && (
                  <>
                    <span className="badge bg-warning text-dark">editando</span>
                    <button className="btn btn-link btn-sm p-0 text-decoration-none"
                      onClick={cancelarEdicionRegla}>
                      Cancelar edición
                    </button>
                  </>
                )}
              </div>
              <div id="form-regla" className="row g-2 align-items-end">
                <div className="col-md-6">
                  <label className="form-label small mb-1">
                    Regla — palabras clave{' '}
                    {esEdicionPorTercero && !reglaPatron.trim()
                      ? <span className="text-muted">(regla por tercero)</span>
                      : <span className="text-danger">(obligatorio)</span>}
                  </label>
                  <input className="form-control form-control-sm" value={reglaPatron}
                    placeholder="diezmo, diezmos, la decima parte"
                    onChange={e => setReglaPatron(e.target.value)} />
                </div>
                <div className="col-md-3">
                  <label className="form-label small mb-1">
                    {reglaPatron.trim() ? 'Tercero a asignar' : 'Tercero'}
                    <span className="text-muted"> (opcional)</span>
                  </label>
                  <Autocompletar campo="regla-tercero" value={reglaTercero}
                    onChange={setReglaTercero} options={opcionesTerceros}
                    placeholder="Cédula" />
                </div>
                <div className="col-md-3">
                  <label className="form-label small mb-1">
                    Cuenta <span className="text-muted">(opcional)</span>
                  </label>
                  <Autocompletar campo="regla-cuenta" value={reglaCuenta}
                    onChange={setReglaCuenta} options={opcionesCuentas}
                    placeholder="Código o descripción" />
                </div>
              </div>
              <div className="row g-2 align-items-end mt-1">
                <div className="col-md-4">
                  <label className="form-label small mb-1">
                    Centro de costo <span className="text-muted">(opcional)</span>
                  </label>
                  <Autocompletar campo="regla-centroCosto" value={reglaCentroCosto}
                    onChange={setReglaCentroCosto} options={opcionesCentros}
                    placeholder="Código o descripción" />
                </div>
                <div className="col-md-4">
                  <label className="form-label small mb-1">Valor exacto (opcional)</label>
                  <input type="number" step="0.01" className="form-control form-control-sm"
                    value={reglaValor} placeholder="Vacío = cualquier monto"
                    onChange={e => setReglaValor(e.target.value)} />
                </div>
                <div className="col-md-4 d-flex justify-content-end gap-2">
                  {reglaEditando && (
                    <button className="btn btn-outline-secondary btn-sm px-3"
                      onClick={cancelarEdicionRegla}>
                      Cancelar
                    </button>
                  )}
                  <button className="btn btn-primary btn-sm px-3" onClick={guardarRegla}
                    disabled={guardandoRegla
                      || (!reglaPatron.trim() && !(esEdicionPorTercero && reglaTercero.trim()))
                      || !(reglaTercero.trim() || reglaCuenta.trim() || reglaCentroCosto.trim())}>
                    {guardandoRegla
                      ? <><span className="spinner-border spinner-border-sm me-1"></span>Guardando...</>
                      : reglaEditando
                        ? <><i className="bi bi-save me-1"></i>Actualizar regla</>
                        : <><i className="bi bi-plus-lg me-1"></i>Guardar regla</>}
                  </button>
                </div>
              </div>
              <div className="text-muted small mt-1">
                La <strong>regla</strong> son las palabras clave separadas por coma; cada una puede
                ser una palabra o una frase. La coincidencia es por palabra/frase completa y contigua.
                Tercero, cuenta y centro de costo son opcionales; si no indica palabras clave, la regla
                se aplica a los movimientos del tercero indicado.
              </div>

              {reglas.length > 0 && (
                <div className="mt-3">
                  <div className="fw-semibold small mb-2">Reglas guardadas ({reglas.length})</div>
                  <div className="table-responsive" style={{ maxHeight: 300 }}>
                    <table className="table table-sm mb-0">
                      <thead className="table-light">
                        <tr>
                          <th>Tercero</th><th>Concepto</th><th>Cuenta</th>
                          <th>Centro de costo</th>
                          <th className="text-end">Valor</th><th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {reglas.map(rg => (
                          <tr key={rg.id} className={rg.id === reglaEditando ? 'table-warning' : ''}>
                            <td className="small">{rg.tercero ? `${rg.tercero} — ${rg.tercero_nombre}` : ''}</td>
                            <td className="small"><code>{rg.patron}</code></td>
                            <td className="small">
                              {rg.cuenta
                                ? <><code>{rg.cuenta}</code> {rg.cuenta_descripcion}</>
                                : ''}
                            </td>
                            <td className="small">
                              {rg.centro_costo
                                ? <><code>{rg.centro_costo}</code> {rg.centro_costo_descripcion}</>
                                : ''}
                            </td>
                            <td className="small text-end">{rg.valor != null ? formatMoney(rg.valor) : ''}</td>
                            <td className="text-end text-nowrap">
                              <button className="btn btn-sm btn-outline-primary me-1"
                                title="Editar regla" onClick={() => editarRegla(rg)}>
                                <i className="bi bi-pencil"></i>
                              </button>
                              <button className="btn btn-sm btn-outline-danger"
                                title="Eliminar regla"
                                onClick={() =>
                                  deleteRegla(rg.id).then(() => {
                                    setReglas(x => x.filter(r => r.id !== rg.id));
                                    if (reglaEditando === rg.id) cancelarEdicionRegla();
                                  }).catch(() => {})}>
                                <i className="bi bi-trash"></i>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Ventana flotante: borradores guardados en la base de datos ── */}
      {mostrarBorradores && (
        <div className="position-fixed top-0 start-0 w-100 h-100 d-flex justify-content-center align-items-start"
          style={{ background: 'rgba(0,0,0,0.45)', zIndex: 1060, padding: '48px 16px', overflowY: 'auto' }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) setMostrarBorradores(false); }}>
          <div className="bg-white rounded shadow" style={{ width: 'min(820px, 100%)' }}>
            <div className="d-flex justify-content-between align-items-center border-bottom px-3 py-2">
              <span className="fw-semibold">
                <i className="bi bi-folder2-open me-2 text-success"></i>Borradores en la base de datos
              </span>
              <button className="btn btn-sm btn-outline-secondary" onClick={() => setMostrarBorradores(false)}
                title="Cerrar">
                <i className="bi bi-x-lg"></i>
              </button>
            </div>
            <div className="p-3">
              <div className="alert alert-light border py-2 px-3 small mb-3">
                <i className="bi bi-info-circle me-1 text-primary"></i>
                Importaciones guardadas sin terminar. Puede reanudar una para continuar desde
                cualquier equipo o eliminarla definitivamente. Los borradores se identifican por
                cuenta del banco y periodo.
              </div>
              {borradoresPendientes.length === 0 ? (
                <div className="text-muted small py-3 text-center">
                  No hay borradores activos.
                </div>
              ) : (
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0">
                    <thead className="table-light">
                      <tr>
                        <th>Cuenta</th><th>Periodo</th><th>Estado</th>
                        <th>Actualizado</th><th className="text-end">Acciones</th>
                      </tr>
                    </thead>
                    <tbody>
                      {borradoresPendientes.map(b => (
                        <tr key={b.id}>
                          <td className="small">
                            <code>{b.cuenta_banco}</code> {b.cuenta_banco_descripcion}
                          </td>
                          <td className="small text-nowrap">{b.periodo}</td>
                          <td className="small">
                            {b.estado === 'C'
                              ? <span className="badge bg-warning text-dark">
                                  En curso{b.en_curso_por_nombre ? ` · ${b.en_curso_por_nombre}` : ''}
                                </span>
                              : <span className="badge bg-secondary">Borrador</span>}
                          </td>
                          <td className="small text-nowrap">
                            {b.updated_at ? new Date(b.updated_at).toLocaleString('es-CO') : ''}
                          </td>
                          <td className="text-end text-nowrap">
                            <button className="btn btn-sm btn-success me-1" onClick={() => reanudarBorrador(b)}>
                              <i className="bi bi-play-fill me-1"></i>Reanudar
                            </button>
                            <button className="btn btn-sm btn-outline-danger"
                              title="Eliminar definitivamente" onClick={() => eliminarBorradorPendiente(b)}>
                              <i className="bi bi-trash"></i>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
