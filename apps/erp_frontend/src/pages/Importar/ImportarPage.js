import { Navigate, useParams } from 'react-router-dom';
import MainLayout from '../../components/layout/MainLayout';
import TopBar from '../../components/layout/TopBar';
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
import { IMPORTADORES } from './importadores';

// Mapa slug → componente. Solo aquí se asocian los importadores concretos;
// el SideMenu usa únicamente los metadatos (IMPORTADORES), sin montar ninguno.
const COMPONENTES = {
  cuentas:            ImportadorCuentas,
  terceros:           ImportadorTerceros,
  membresias:         ImportadorMembresia,
  cargos:             ImportadorCargos,
  areas_trabajo:      ImportadorAreasTrabajo,
  equipos_trabajo:    ImportadorEquiposTrabajo,
  categorias_activos: ImportadorCategorias,
  ubicaciones_activos:ImportadorUbicaciones,
  estados_activos:    ImportadorEstadosActivos,
  activos_fijos:      ImportadorActivos,
  centros_costo:      ImportadorCentrosCosto,
  comprobantes:       ImportadorComprobantes,
  movicont:           ImportadorMoviCont,
  bancario:           ImportadorBancario,
  plantillas:         ImportadorPlantillas,
  det_plantillas:     ImportadorDetallePlantillas,
};

export default function ImportarPage() {
  const { modulo } = useParams();
  const item = IMPORTADORES.find(m => m.slug === modulo);
  const Componente = item ? COMPONENTES[item.slug] : null;

  if (!item || !Componente) {
    return <Navigate to={`/importar/${IMPORTADORES[0].slug}`} replace />;
  }

  return (
    <MainLayout>
      <TopBar title="Importar datos: Carga de archivos csv" />
      <div className="px-4 pb-4">
        <Componente />
      </div>
    </MainLayout>
  );
}
