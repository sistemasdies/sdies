import { useAuth } from '../context/AuthContext';

const MODULE_MAP = {
  '/cuentas':             'plan_cuentas',
  '/asientos':            'asientos',
  '/asientos/plantilla':  'asientos_plantilla',
  '/plantillas':          'plantillas',
  '/terceros':            'terceros',
  '/centros-costo':       'centros_costo',
  '/comprobantes':        'comprobantes',
  '/periodos':            'periodos',
  '/reportes':            'reportes',
  '/informes/libro-diario':      'reportes',
  '/informes/auxiliares':        'auxiliares',
  '/informes/comparativo-meses': 'saldos_meses',
  '/informes/presupuesto-vs-real': 'presupuesto',
  '/procesos/generar-presupuesto': 'generar_presupuesto',
  '/procesos/cierre-periodo': 'periodos',
  '/importar':            'importar',
  '/procesos/exportar-datos': 'exportar',
  '/procesos/correccion-datos': 'correccion_datos',
  '/configuracion/datos-generales': 'datos_generales',
  '/configuracion/controles': 'controles',
  '/configuracion/idiomas': 'idiomas',
  '/usuarios':            'usuarios',
  '/roles':               'roles',
  '/secretaria/membresia':'membresias',
  '/secretaria/congregaciones': 'congregaciones',
  '/secretaria/estados':        'estados',
  '/secretaria/estados-pastor': 'estadospastor',
  '/secretaria/pastores':      'pastores',
  '/activos/categorias':       'activos',
  '/activos/ubicaciones':      'activos',
  '/activos/estados':          'activos',
  '/activos/activos':          'activos',
  '/vista-rapida':            'vista_rapida',
  '/agenda':                  'agenda',
  '/agenda/tipos-evento':     'tipos_evento',
};

export function usePerm(pathname) {
  const { hasModulePermission } = useAuth();

  const path = pathname || '';
  const mod = MODULE_MAP[path] || MODULE_MAP[path.replace(/\/[^/]+$/, '')];

  if (!mod) return { canEnter: true, canList: true, canAdd: true, canEdit: true, canDel: true, canAnular: true };

  return {
    canEnter:  hasModulePermission(mod, 'acceder'),
    canList:   hasModulePermission(mod, 'listar'),
    canAdd:    hasModulePermission(mod, 'agregar'),
    canEdit:   hasModulePermission(mod, 'editar'),
    canDel:    hasModulePermission(mod, 'borrar'),
    canAnular: hasModulePermission(mod, 'anular'),
    module:    mod,
  };
}
