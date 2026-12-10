// Catálogo único de importadores de datos.
// Orden de aparición en el menú "Importar datos" (fijado por el usuario).
// `slug` es el identificador de ruta (/importar/<slug>) y no cambia;
// `label` es el nombre visible en el SideMenu.
export const IMPORTADORES = [
  { slug: 'categorias_activos', label: 'Activos.Categ',       icon: 'bi-tags',              color: 'warning' },
  { slug: 'estados_activos',    label: 'Activos.Estados',     icon: 'bi-check2-circle',     color: 'success' },
  { slug: 'ubicaciones_activos',label: 'Activos.Ubicac',      icon: 'bi-geo-alt',           color: 'info'    },
  { slug: 'activos_fijos',      label: 'Activos',             icon: 'bi-pc-display',        color: 'primary' },
  { slug: 'centros_costo',      label: 'Centro Costos',       icon: 'bi-bullseye',          color: 'warning' },
  { slug: 'cuentas',            label: 'Cuentas',             icon: 'bi-diagram-3',         color: 'success' },
  { slug: 'bancario',           label: 'ExtractoBank',        icon: 'bi-bank',              color: 'info'    },
  { slug: 'comprobantes',       label: 'Libros',              icon: 'bi-receipt',           color: 'info'    },
  { slug: 'membresias',         label: 'Membresia',           icon: 'bi-person-vcard',      color: 'success' },
  { slug: 'movicont',           label: 'Movicont',            icon: 'bi-journal-arrow-up',  color: 'success' },
  { slug: 'plantillas',         label: 'Plantillas.Titulo',   icon: 'bi-journals',          color: 'success' },
  { slug: 'det_plantillas',     label: 'Plantillas.Detalle',  icon: 'bi-list-ul',           color: 'primary' },
  { slug: 'terceros',           label: 'Terceros',            icon: 'bi-people',            color: 'primary' },
  { slug: 'areas_trabajo',      label: 'Trabajo.Áreas',       icon: 'bi-grid',              color: 'success' },
  { slug: 'cargos',             label: 'Trabajo.Cargos',      icon: 'bi-briefcase',         color: 'primary' },
  { slug: 'equipos_trabajo',    label: 'Trabajo.Equipos',     icon: 'bi-people-fill',       color: 'info'    },
];
