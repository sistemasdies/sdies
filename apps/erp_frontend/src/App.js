import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import useIdleLogout from './hooks/useIdleLogout';

import LoginPage         from './pages/Login/LoginPage';
import RecuperarContrasena from './pages/RecuperarContrasena/RecuperarContrasena';
import ConfigurarVerificacion from './pages/ConfigurarVerificacion/ConfigurarVerificacion';
import DashboardPage     from './pages/Dashboard/DashboardPage';
import AuditoriaPage     from './pages/Auditoria/AuditoriaPage';
import VistaRapidaPage  from './pages/Dashboard/VistaRapidaPage';
import CuentasPage       from './pages/Cuentas/CuentasPage';
import AsientosPage      from './pages/Asientos/AsientosPage';
import NuevoAsientoPage  from './pages/Asientos/NuevoAsientoPage';
import TercerosPage      from './pages/Terceros/TercerosPage';
import CentroCostosPage  from './pages/CentroCostos/CentroCostosPage';
import CongregacionesPage from './pages/Congregaciones/CongregacionesPage';
import ReportesPage      from './pages/Reportes/ReportesPage';
import PeriodosPage      from './pages/Periodos/PeriodosPage';
import UsuariosPage      from './pages/Usuarios/UsuariosPage';
import RolesPage         from './pages/Roles/RolesPage';
import ImportarPage        from './pages/Importar/ImportarPage';
import ComprobantesPage  from './pages/Comprobantes/ComprobantesPage';
import PlantillasPage     from './pages/Plantillas/PlantillasPage';
import AsientoConPlantilla from './pages/Asientos/AsientoConPlantilla';
import CopiaSeguridadPage from './pages/Procesos/CopiaSeguridadPage';
import ExportarDatosPage  from './pages/Procesos/ExportarDatosPage';
import CorreccionDatosPage from './pages/Procesos/CorreccionDatosPage';
import CierrePeriodoPage from './pages/Procesos/CierrePeriodoPage';
import DatosGeneralesPage from './pages/Configuracion/DatosGeneralesPage';
import ControlesPage from './pages/Configuracion/ControlesPage';
import IdiomasPage      from './pages/Idiomas/IdiomasPage';
import GenerarPresupuestoPage from './pages/Presupuesto/GenerarPresupuestoPage';
import PresupuestoVsRealPage from './pages/Presupuesto/PresupuestoVsRealPage';
import BloquearFechaPage from './pages/BloquearFecha/BloquearFechaPage';
import LibroDiarioPage   from './pages/Informes/LibroDiarioPage';
import AuxiliaresPage    from './pages/Informes/AuxiliaresPage';
import ComparativoMesesPage from './pages/Informes/ComparativoMesesPage';
import MembresiaPage    from './pages/Membresia/MembresiaPage';
import PastoresPage     from './pages/Pastores/PastoresPage';
import EstadosPage      from './pages/Estados/EstadosPage';
import CategoriasPage  from './pages/Activos/CategoriasPage';
import UbicacionesPage from './pages/Activos/UbicacionesPage';
import EstadosActivosPage from './pages/Activos/EstadosActivosPage';
import ActivosPage     from './pages/Activos/ActivosPage';
import AsistenciaPage  from './pages/Actividades/AsistenciaPage';
import AcontecimientosPage from './pages/Actividades/AcontecimientosPage';
import VisitacionPage from './pages/Actividades/VisitacionPage';
import EstadosPastorPage from './pages/EstadosPastor/EstadosPastorPage';
import CargosPage from './pages/Cargos/CargosPage';
import AreasTrabajoPage from './pages/AreasTrabajo/AreasTrabajoPage';
import EquiposTrabajoPage from './pages/EquiposTrabajo/EquiposTrabajoPage';
import ActasPage from './pages/Actas/ActasPage';
import ActaFormPage from './pages/Actas/ActaFormPage';
import ActaViewPage from './pages/Actas/ActaViewPage';
import FirmaPublicaPage from './pages/Actas/FirmaPublicaPage';
import AgendaPage from './pages/Agenda/AgendaPage';
import TiposEventoPage from './pages/Agenda/TiposEventoPage';

function PrivateRoute({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return (
    <div className="min-vh-100 d-flex align-items-center justify-content-center">
      <div className="spinner-border text-success" role="status"></div>
    </div>
  );
  if (!user) return <Navigate to="/login" replace />;
  if (user.verificacion_pendiente && location.pathname !== '/configurar-verificacion')
    return <Navigate to="/configurar-verificacion" replace />;
  return children;
}

function AppRoutes() {
  const { user } = useAuth();
  useIdleLogout();
  return (
    <Routes>
      <Route path="/login"          element={user ? <Navigate to="/dashboard" /> : <LoginPage />} />
      <Route path="/recuperar-contrasena" element={<RecuperarContrasena />} />
      <Route path="/firmar-acta/:token" element={<FirmaPublicaPage />} />
      <Route path="/configurar-verificacion"
        element={<PrivateRoute><ConfigurarVerificacion /></PrivateRoute>} />
      <Route path="/dashboard"      element={<PrivateRoute><DashboardPage /></PrivateRoute>} />
<Route path="/vista-rapida"   element={<PrivateRoute><VistaRapidaPage /></PrivateRoute>} />
      <Route path="/cuentas"        element={<PrivateRoute><CuentasPage /></PrivateRoute>} />
      <Route path="/asientos"       element={<PrivateRoute><AsientosPage /></PrivateRoute>} />
      <Route path="/asientos/nuevo" element={<PrivateRoute><NuevoAsientoPage /></PrivateRoute>} />
      <Route path="/terceros"       element={<PrivateRoute><TercerosPage /></PrivateRoute>} />
      <Route path="/centros-costo"  element={<PrivateRoute><CentroCostosPage /></PrivateRoute>} />
      <Route path="/reportes"       element={<PrivateRoute><ReportesPage /></PrivateRoute>} />
      <Route path="/periodos"       element={<PrivateRoute><PeriodosPage /></PrivateRoute>} />
      <Route path="/usuarios"       element={<PrivateRoute><UsuariosPage /></PrivateRoute>} />
      <Route path="/roles"          element={<PrivateRoute><RolesPage /></PrivateRoute>} />
      <Route path="/comprobantes"      element={<PrivateRoute><ComprobantesPage /></PrivateRoute>} />
      <Route path="/plantillas"        element={<PrivateRoute><PlantillasPage /></PrivateRoute>} />
      <Route path="/asientos/plantilla" element={<PrivateRoute><AsientoConPlantilla /></PrivateRoute>} />
      <Route path="/importar"          element={<PrivateRoute><Navigate to="/importar/categorias_activos" replace /></PrivateRoute>} />
      <Route path="/importar/:modulo"  element={<PrivateRoute><ImportarPage /></PrivateRoute>} />
      <Route path="/procesos/bloquear-fecha"      element={<PrivateRoute><BloquearFechaPage /></PrivateRoute>} />
      <Route path="/procesos/cierre-periodo"      element={<PrivateRoute><CierrePeriodoPage /></PrivateRoute>} />
      <Route path="/procesos/generar-balance"     element={<PrivateRoute><Navigate to="/dashboard" replace /></PrivateRoute>} />
      <Route path="/procesos/generar-presupuesto" element={<PrivateRoute><GenerarPresupuestoPage /></PrivateRoute>} />
      <Route path="/procesos/control-presupuestal" element={<PrivateRoute><Navigate to="/informes/presupuesto-vs-real" replace /></PrivateRoute>} />
      <Route path="/procesos/correccion-datos"    element={<PrivateRoute><CorreccionDatosPage /></PrivateRoute>} />
      <Route path="/procesos/copia-seguridad"     element={<PrivateRoute><CopiaSeguridadPage /></PrivateRoute>} />
      <Route path="/procesos/exportar-datos"      element={<PrivateRoute><ExportarDatosPage /></PrivateRoute>} />
<Route path="/auditoria"                    element={<PrivateRoute><AuditoriaPage /></PrivateRoute>} />
      <Route path="/configuracion/datos-generales" element={<PrivateRoute><DatosGeneralesPage /></PrivateRoute>} />
      <Route path="/configuracion/controles"        element={<PrivateRoute><ControlesPage /></PrivateRoute>} />
      <Route path="/configuracion/idiomas"        element={<PrivateRoute><IdiomasPage /></PrivateRoute>} />
      <Route path="/secretaria/membresia"        element={<PrivateRoute><MembresiaPage /></PrivateRoute>} />
      <Route path="/secretaria/congregaciones"   element={<PrivateRoute><CongregacionesPage /></PrivateRoute>} />
<Route path="/secretaria/estados"          element={<PrivateRoute><EstadosPage /></PrivateRoute>} />
<Route path="/secretaria/pastores"         element={<PrivateRoute><PastoresPage /></PrivateRoute>} />
<Route path="/secretaria/estados-pastor"   element={<PrivateRoute><EstadosPastorPage /></PrivateRoute>} />
      <Route path="/secretaria/cargos"           element={<PrivateRoute><CargosPage /></PrivateRoute>} />
      <Route path="/secretaria/areas-trabajo"    element={<PrivateRoute><AreasTrabajoPage /></PrivateRoute>} />
      <Route path="/secretaria/equipos-trabajo"  element={<PrivateRoute><EquiposTrabajoPage /></PrivateRoute>} />
      <Route path="/secretaria/actas"            element={<PrivateRoute><ActasPage /></PrivateRoute>} />
      <Route path="/secretaria/actas/nueva"      element={<PrivateRoute><ActaFormPage /></PrivateRoute>} />
      <Route path="/secretaria/actas/:id"        element={<PrivateRoute><ActaFormPage /></PrivateRoute>} />
      <Route path="/secretaria/actas/:id/ver"    element={<PrivateRoute><ActaViewPage /></PrivateRoute>} />
<Route path="/activos/categorias"         element={<PrivateRoute><CategoriasPage /></PrivateRoute>} />
<Route path="/activos/ubicaciones"        element={<PrivateRoute><UbicacionesPage /></PrivateRoute>} />
<Route path="/activos/estados"            element={<PrivateRoute><EstadosActivosPage /></PrivateRoute>} />
<Route path="/activos/activos"            element={<PrivateRoute><ActivosPage /></PrivateRoute>} />
      <Route path="/actividades/asistencia"       element={<PrivateRoute><AsistenciaPage /></PrivateRoute>} />
      <Route path="/actividades/acontecimientos"  element={<PrivateRoute><AcontecimientosPage /></PrivateRoute>} />
      <Route path="/actividades/visitacion"       element={<PrivateRoute><VisitacionPage /></PrivateRoute>} />
      <Route path="/agenda"                 element={<PrivateRoute><AgendaPage /></PrivateRoute>} />
      <Route path="/agenda/tipos-evento"    element={<PrivateRoute><TiposEventoPage /></PrivateRoute>} />
      <Route path="/informes/libro-diario"        element={<PrivateRoute><LibroDiarioPage /></PrivateRoute>} />
      <Route path="/informes/auxiliares"          element={<PrivateRoute><AuxiliaresPage /></PrivateRoute>} />
      <Route path="/informes/comparativo-meses"   element={<PrivateRoute><ComparativoMesesPage /></PrivateRoute>} />
      <Route path="/informes/balances"            element={<PrivateRoute><Navigate to="/dashboard" replace /></PrivateRoute>} />
      <Route path="/informes/presupuesto-vs-real" element={<PrivateRoute><PresupuestoVsRealPage /></PrivateRoute>} />
      <Route path="/"               element={<Navigate to="/dashboard" replace />} />
      <Route path="*"               element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}

export default function App() {
  useEffect(() => {
    const handler = (e) => {
      if (e.ctrlKey && e.key === 'g') {
        e.preventDefault();
        const form = document.querySelector('form:not([style*="display: none"])');
        if (form) { form.requestSubmit(); return; }
        const btn = Array.from(document.querySelectorAll('button'))
          .find(b => b.textContent.includes('Guardar') && !b.disabled);
        if (btn) btn.click();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, []);

  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
        <Toaster position="top-right" toastOptions={{
          success: { style: { background: '#198754', color: '#fff' } },
          error:   { style: { background: '#dc3545', color: '#fff' } },
          duration: 4000,
        }} />
      </BrowserRouter>
    </AuthProvider>
  );
}
