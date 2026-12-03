import { useState } from 'react';
import MainLayout from '../../components/layout/MainLayout';
import TopBar from '../../components/layout/TopBar';
import PageHeader from '../../components/common/PageHeader';
import ImportadorCuentas           from './ImportadorCuentas';
import ImportadorTerceros          from './ImportadorTerceros';
import ImportadorCentrosCosto      from './ImportadorCentrosCosto';
import ImportadorComprobantes      from './ImportadorComprobantes';
import ImportadorPlantillas        from './ImportadorPlantillas';
import ImportadorDetallePlantillas from './ImportadorDetallePlantillas';
import ImportadorMoviCont          from './ImportadorMoviCont';
import ImportadorBancario          from './ImportadorBancario';
import ImportadorMembresia        from './ImportadorMembresia';
import ImportadorCargos           from './ImportadorCargos';
import ImportadorAreasTrabajo     from './ImportadorAreasTrabajo';
import ImportadorEquiposTrabajo   from './ImportadorEquiposTrabajo';
import ImportadorCategorias       from './ImportadorCategorias';
import ImportadorUbicaciones     from './ImportadorUbicaciones';
import ImportadorEstadosActivos  from './ImportadorEstadosActivos';
import ImportadorActivos         from './ImportadorActivos';

const MODULOS = [
  { id: 'cuentas',          label: 'Plan de Cuentas',       icon: 'bi-diagram-3',    color: 'success' },
  { id: 'terceros',         label: 'Terceros',               icon: 'bi-people',       color: 'primary' },
  { id: 'membresias',       label: 'Membresía',              icon: 'bi-person-vcard', color: 'success' },
  { id: 'cargos',           label: 'Cargos',                 icon: 'bi-briefcase',    color: 'primary' },
  { id: 'areas_trabajo',    label: 'Áreas de Trabajo',       icon: 'bi-grid',         color: 'success' },
  { id: 'equipos_trabajo',  label: 'Equipos de Trabajo',     icon: 'bi-people-fill',  color: 'info'    },
  { id: 'categorias_activos', label: 'Categorías Activos',   icon: 'bi-tags', color: 'warning' },
  { id: 'ubicaciones_activos', label: 'Ubicaciones Activos', icon: 'bi-geo-alt', color: 'info' },
  { id: 'estados_activos', label: 'Estados Activos',         icon: 'bi-check2-circle', color: 'success' },
  { id: 'activos_fijos',   label: 'Activos Fijos',           icon: 'bi-pc-display', color: 'primary' },
  { id: 'centros_costo',    label: 'Centros de Costo',       icon: 'bi-bullseye',     color: 'warning' },
  { id: 'comprobantes',     label: 'Comprobantes',           icon: 'bi-receipt',      color: 'info'    },
  { id: 'movicont',         label: 'Movimientos (MoviCont)', icon: 'bi-journal-arrow-up', color: 'success' },
  { id: 'bancario',         label: 'Extracto Bancario',      icon: 'bi-bank',             color: 'info'    },
  { id: 'plantillas',       label: 'Títulos de Plantillas',  icon: 'bi-journals',     color: 'success' },
  { id: 'det_plantillas',   label: 'Detalles de Plantillas', icon: 'bi-list-ul',      color: 'primary' },
];

export default function ImportarPage() {
  const [activo, setActivo] = useState('cuentas');

  return (
    <MainLayout>
      <TopBar title="Importar Datos" />
      <div className="p-4">
        <PageHeader title="Importar Datos"
          subtitle="Carga masiva desde archivos CSV" />

        <div className="card border-0 shadow-sm mb-4">
          <div className="card-body p-2">
            <div className="d-flex gap-2 flex-wrap">
              {MODULOS.map(m => (
                <button key={m.id}
                  className={`btn btn-${activo===m.id?m.color:'outline-'+m.color} d-flex align-items-center gap-2`}
                  onClick={() => setActivo(m.id)}>
                  <i className={`bi ${m.icon}`}></i>
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {activo === 'cuentas'        && <ImportadorCuentas />}
        {activo === 'terceros'       && <ImportadorTerceros />}
        {activo === 'membresias'     && <ImportadorMembresia />}
        {activo === 'cargos'         && <ImportadorCargos />}
        {activo === 'areas_trabajo'  && <ImportadorAreasTrabajo />}
        {activo === 'equipos_trabajo'&& <ImportadorEquiposTrabajo />}
        {activo === 'categorias_activos' && <ImportadorCategorias />}
        {activo === 'ubicaciones_activos' && <ImportadorUbicaciones />}
        {activo === 'estados_activos' && <ImportadorEstadosActivos />}
        {activo === 'activos_fijos'  && <ImportadorActivos />}        {activo === 'centros_costo'  && <ImportadorCentrosCosto />}
        {activo === 'comprobantes'   && <ImportadorComprobantes />}
        {activo === 'movicont'       && <ImportadorMoviCont />}
        {activo === 'bancario'       && <ImportadorBancario />}
        {activo === 'plantillas'     && <ImportadorPlantillas />}
        {activo === 'det_plantillas' && <ImportadorDetallePlantillas />}
      </div>
    </MainLayout>
  );
}