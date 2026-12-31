import { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { IMPORTADORES } from '../../pages/Importar/importadores';

const MENU = [
  { to: '/dashboard',           icon: 'bi-speedometer2',        label: 'Dashboard',               mod: null },
  { to: '/vista-rapida',        icon: 'bi-lightning-charge',    label: 'Vista Rápida',            mod: 'vista_rapida' },
];

const GRUPOS = [
  {
    key: 'contabilidad',
    icon: 'bi-calculator',
    label: 'Contabilidad',
    mod: null,
    requerir_hijos: true,
    hijos: [
      { to: '/asientos',            icon: 'bi-journal-text',        label: 'Asientos',                mod: 'asientos' },
      { to: '/asientos/plantilla',  icon: 'bi-layout-text-window',  label: 'Asiento con plantilla',   mod: 'asientos_plantilla' },
      { to: '/cuentas',             icon: 'bi-diagram-3',           label: 'Plan de Cuentas',         mod: 'plan_cuentas' },
      { to: '/plantillas',          icon: 'bi-journals',            label: 'Plantillas contables',    mod: 'plantillas' },
      { to: '/comprobantes',        icon: 'bi-receipt',             label: 'Comprobantes',            mod: 'comprobantes' },
      { to: '/centros-costo',       icon: 'bi-bullseye',            label: 'Centros de Costo',        mod: 'centros_costo' },
      { to: '/terceros',            icon: 'bi-people',             label: 'Terceros',                mod: 'terceros' },
      {
        key: 'reportes',
        icon: 'bi-bar-chart-line',
        label: 'Reportes',
        mod: null,
        requerir_hijos: true,
        hijos: [
          { to: '/informes/libro-diario',        icon: 'bi-journal-text',  label: 'Libro Diario',        mod: 'reportes' },
          { to: '/informes/auxiliares',          icon: 'bi-list-ul',       label: 'Auxiliares',          mod: 'auxiliares' },
          { to: '/informes/comparativo-meses',    icon: 'bi-calendar3',     label: 'Saldos Meses/Años',   mod: 'saldos_meses' },
          { to: '/informes/presupuesto-vs-real',  icon: 'bi-graph-up-arrow', label: 'Presupuesto vs Real', mod: 'presupuesto' },
          { to: '/reportes',                    icon: 'bi-cash-coin',        label: 'Balances',          mod: 'reportes' },
        ],
      },
    ],
  },
  {
    key: 'procesos',
    icon: 'bi-gear',
    label: 'Procesos',
    mod: null,
    requerir_hijos: true,
    hijos: [
      { to: '/procesos/bloquear-fecha',     icon: 'bi-calendar-x',     label: 'Bloquear Fecha',     mod: 'usuarios' },
      { to: '/procesos/cierre-periodo',    icon: 'bi-calendar-check', label: 'Cierre de Periodo',   mod: 'periodos' },
      { to: '/procesos/generar-presupuesto', icon: 'bi-journal-check', label: 'Generar Presupuesto', mod: 'generar_presupuesto' },
      { to: '/procesos/correccion-datos',  icon: 'bi-tools',          label: 'Corrección de Datos', mod: 'correccion_datos' },
      { to: '/procesos/copia-seguridad',   icon: 'bi-database-down',  label: 'Copia de Seguridad',  soloStaff: true },
      { to: '/procesos/exportar-datos',    icon: 'bi-cloud-download', label: 'Exportar datos',     mod: 'exportar' },
      { to: '/auditoria',                  icon: 'bi-shield-check',   label: 'Logs de Auditoría', soloStaff: true },
    ],
  },
  {
    key: 'importar',
    icon: 'bi-cloud-upload',
    label: 'Importar datos',
    mod: 'importar',
    requerir_hijos: true,
    base: '/importar',
    hijos: IMPORTADORES.map(m => ({
      to: `/importar/${m.slug}`,
      icon: m.icon,
      label: m.label,
      mod: 'importar',
    })),
  },
  {
    key: 'secretaria',
    icon: 'bi-building',
    label: 'Secretaría',
    mod: null,
    requerir_hijos: true,
    hijos: [
      { to: '/secretaria/membresia', icon: 'bi-person-badge', label: 'Membresía', mod: 'membresias' },
      { to: '/secretaria/estados', icon: 'bi-tags', label: 'Estados Membresía', mod: 'estados' },
      { to: '/secretaria/estados-pastor', icon: 'bi-tags', label: 'Estados Pastor', mod: 'estadospastor' },
      { to: '/secretaria/pastores', icon: 'bi-person-badge', label: 'Pastores', mod: 'pastores' },
      { to: '/secretaria/congregaciones', icon: 'bi-house-door', label: 'Congregaciones', mod: 'congregaciones' },
      { to: '/secretaria/cargos', icon: 'bi-briefcase', label: 'Cargos', mod: 'cargos' },
      { to: '/secretaria/areas-trabajo', icon: 'bi-grid', label: 'Áreas de Trabajo', mod: 'areas_trabajo' },
      { to: '/secretaria/equipos-trabajo', icon: 'bi-people-fill', label: 'Equipos de Trabajo', mod: 'equipos_trabajo' },
      { to: '/secretaria/actas', icon: 'bi-file-text', label: 'Actas de Reunión', mod: 'actas' },
    ],
  },
  {
    key: 'activos_fijos',
    icon: 'bi-pc-display',
    label: 'Activos Fijos',
    mod: null,
    requerir_hijos: true,
    hijos: [
      { to: '/activos/categorias', icon: 'bi-tags', label: 'Categorías', mod: 'activos' },
      { to: '/activos/ubicaciones', icon: 'bi-geo-alt', label: 'Ubicaciones', mod: 'activos' },
      { to: '/activos/estados', icon: 'bi-check2-circle', label: 'Estados', mod: 'activos' },
      { to: '/activos/activos', icon: 'bi-pc-display', label: 'Activos', mod: 'activos' },
    ],
  },
  {
    key: 'agenda',
    icon: 'bi-calendar3',
    label: 'Agenda',
    mod: null,
    requerir_hijos: true,
    hijos: [
      { to: '/agenda', icon: 'bi-calendar3', label: 'Calendario', mod: 'agenda' },
      { to: '/agenda/tipos-evento', icon: 'bi-tags', label: 'Tipos de Evento', mod: 'tipos_evento' },
    ],
  },
  {
    key: 'actividades',
    icon: 'bi-calendar-event',
    label: 'Actividades',
    mod: null,
    requerir_hijos: true,
    hijos: [
      { to: '/actividades/asistencia', icon: 'bi-people', label: 'Asistencia', mod: 'asistencia' },
      { to: '/actividades/acontecimientos', icon: 'bi-megaphone', label: 'Acontecimientos', mod: 'acontecimientos' },
      { to: '/actividades/visitacion', icon: 'bi-house-door', label: 'Visitación', mod: 'visitacion' },
    ],
  },
  {
    key: 'configuracion',
    icon: 'bi-sliders',
    label: 'Configuración',
    mod: null,
    requerir_hijos: true,
    hijos: [
      { to: '/configuracion/datos-generales', icon: 'bi-building-gear', label: '1. Datos Generales', mod: 'datos_generales' },
      { to: '/configuracion/controles',       icon: 'bi-sliders2',      label: '2. Controles',      mod: 'controles' },
      { to: '/configuracion/idiomas',          icon: 'bi-translate',      label: 'Idiomas',         mod: 'idiomas' },
      { to: '/roles',                         icon: 'bi-shield',        label: 'Roles',           mod: 'roles' },
      { to: '/usuarios',                      icon: 'bi-person-gear',   label: 'Usuarios',        mod: 'usuarios' },
    ],
  },
];

export default function Sidebar({ onToggle }) {
  const { user, hasModulePermission, logout, marca } = useAuth();
  const location = useLocation();
  const [abiertos, setAbiertos] = useState(() => {
    const inc = {};
    GRUPOS.forEach(g => {
      const abre = g.base
        ? location.pathname.startsWith(g.base)
        : (g.hijos?.some(h =>
            (h.to && location.pathname.startsWith(h.to)) ||
            (h.hijos?.some(n => location.pathname.startsWith(n.to)))));
      if (abre) inc[g.key] = true;
      (g.hijos || []).forEach(h => {
        if (h.hijos?.some(n => location.pathname.startsWith(n.to))) inc[h.key] = true;
      });
    });
    return inc;
  });

  const toggle = (key) => setAbiertos(p => ({ ...p, [key]: !p[key] }));

  const puedeVer = (item) => {
    if (item.soloStaff) return !!(user?.is_superuser || user?.is_staff);
    if (item.requerir_hijos && item.hijos) return item.hijos.some(puedeVer);
    if (!item.mod) return true;
    if (user?.is_superuser) return true;
    // Visible si tiene cualquier permiso del módulo (no solo 'acceder')
    return ['acceder', 'listar', 'agregar', 'editar', 'borrar', 'anular']
      .some(a => hasModulePermission(item.mod, a));
  };

  return (
    <div className="d-flex flex-column bg-dark text-white position-fixed top-0 start-0 bottom-0"
         style={{ width: 240, zIndex: 100, height: '100dvh' }}>
      {/* Logo */}
      <div className="px-3 py-3 border-bottom border-secondary flex-shrink-0 position-relative">
        <button type="button"
          className="btn btn-sm btn-outline-light position-absolute"
          style={{ bottom: 3, right: 8, zIndex: 101 }}
          onClick={onToggle} title="Ocultar menú">
          <i className="bi bi-chevron-left"></i>
        </button>
        <div className="d-flex align-items-center gap-2">
          {marca?.logoDeLaApp
            ? <img src={marca.logoDeLaApp} alt="Logo" style={{ height: 36, maxWidth: 40, objectFit: 'contain' }} />
            : <i className="bi bi-calculator fs-4 text-success"></i>}
          <div className="overflow-hidden">
            <div className="fw-bold small text-truncate">{marca?.NombreOrganizacion || 'SDIES'}</div>
            <div className="text-white-50 text-truncate" style={{ fontSize: 11 }}>
              <i className="bi bi-person-circle me-1"></i>{user?.NameUser || user?.login}
            </div>
            <div className="text-muted text-truncate" style={{ fontSize: 11 }}>
              {marca?.NIT ? `NIT ${marca.NIT}` : 'Sistema Contable'}
            </div>
          </div>
        </div>
      </div>

      {/* Menú */}
      <nav className="flex-grow-1 overflow-auto py-2" style={{ minHeight: 0 }}>
        {MENU.map(({ to, icon, label, mod }) => {
          const visible = puedeVer({ mod });
          if (!visible) return null;
          return (
            <NavLink key={to} to={to}
              className={({ isActive }) =>
                `d-flex align-items-center gap-2 px-3 py-2 text-decoration-none small
                 ${isActive ? 'bg-success text-white' : 'text-white-50'}`}>
              <i className={`bi ${icon}`}></i>
              <span>{label}</span>
            </NavLink>
          );
        })}

        {GRUPOS.map(g => {
          const hijosVisibles = g.hijos.filter(puedeVer);
          const visible = g.mod
            ? puedeVer(g)
            : (g.requerir_hijos ? hijosVisibles.length > 0 : true);
          if (!visible) return null;
          const abierto = abiertos[g.key];
          const activo = g.base
            ? location.pathname.startsWith(g.base)
            : hijosVisibles.some(h =>
                (h.to && location.pathname.startsWith(h.to)) ||
                (h.hijos?.some(n => location.pathname.startsWith(n.to))));
          return (
            <div key={g.key}>
              <button
                className={`d-flex align-items-center gap-2 px-3 py-2 w-100 border-0 bg-transparent text-start small ${
                  abierto || activo ? 'text-white' : 'text-white-50'}`}
                onClick={() => toggle(g.key)}>
                <i className={`bi ${g.icon}`}></i>
                <span className="flex-grow-1">{g.label}</span>
                <i className={`bi bi-chevron-${abierto ? 'down' : 'right'} small`}></i>
              </button>
              {abierto && (
                <div className="ms-3 border-start border-secondary">
                  {hijosVisibles.map(h => {
                    if (h.hijos) {
                      const hijosSub = h.hijos.filter(puedeVer);
                      const abiertoSub = abiertos[h.key];
                      const activoSub = hijosSub.some(n => location.pathname.startsWith(n.to));
                      return (
                        <div key={h.key}>
                          <button
                            className={`d-flex align-items-center gap-2 px-3 py-2 w-100 border-0 bg-transparent text-start small ${
                              abiertoSub || activoSub ? 'text-white' : 'text-white-50'}`}
                            onClick={() => toggle(h.key)}>
                            <i className={`bi ${h.icon}`}></i>
                            <span className="flex-grow-1">{h.label}</span>
                            <i className={`bi bi-chevron-${abiertoSub ? 'down' : 'right'} small`}></i>
                          </button>
                          {abiertoSub && (
                            <div className="ms-3 border-start border-secondary">
                              {hijosSub.map(n => (
                                <NavLink key={n.to} to={n.to}
                                  className={({ isActive }) =>
                                    `d-flex align-items-center gap-2 px-3 py-2 text-decoration-none small
                                     ${isActive ? 'bg-success text-white' : 'text-white-50'}`}>
                                  <i className={`bi ${n.icon}`}></i>
                                  <span>{n.label}</span>
                                </NavLink>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    }
                    return (
                      <NavLink key={h.to} to={h.to}
                        className={({ isActive }) =>
                          `d-flex align-items-center gap-2 px-3 py-2 text-decoration-none small
                           ${isActive ? 'bg-success text-white' : 'text-white-50'}`}>
                        <i className={`bi ${h.icon}`}></i>
                        <span>{h.label}</span>
                      </NavLink>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {/* Línea de división y cerrar sesión al final de la lista de menús */}
        <div className="px-3 py-3 mt-2 border-top border-secondary">
          <button className="btn btn-outline-danger btn-sm w-100" onClick={logout}>
            <i className="bi bi-box-arrow-right me-1"></i>Cerrar sesión
          </button>
        </div>
      </nav>
    </div>
  );
}