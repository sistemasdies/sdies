from django.urls import path
from .views import (BalanceGeneralView, EstadoResultadosView,
                    BalanceComprobacionView, AuxiliaresView, LibroDiarioView,
                    ComparativoMesesView, ExportarReporteView,
                    BackupExportView, BackupImportView, FichaMembresiaView,
                    FichasMembresiaView, EquiposTrabajoReporteView)
from .exportar_datos import ExportarDatosView, ExportarTodoView
urlpatterns = [
    path('balance-general/',     BalanceGeneralView.as_view(),     name='balance-general'),
    path('estado-resultados/',   EstadoResultadosView.as_view(),   name='estado-resultados'),
    path('balance-comprobacion/',BalanceComprobacionView.as_view(),name='balance-comprobacion'),
    path('auxiliares/',          AuxiliaresView.as_view(),         name='auxiliares'),
    path('libro-diario/',        LibroDiarioView.as_view(),        name='libro-diario'),
    path('comparativo-meses/',   ComparativoMesesView.as_view(),   name='comparativo-meses'),
    path('exportar/',            ExportarReporteView.as_view(),    name='exportar-reporte'),
    path('exportar-datos/',      ExportarTodoView.as_view(),       name='exportar-datos-todo'),
    path('exportar-datos/<str:entidad>/', ExportarDatosView.as_view(), name='exportar-datos'),
    path('backup-export/',       BackupExportView.as_view(),       name='backup-export'),
    path('backup-import/',       BackupImportView.as_view(),       name='backup-import'),
    path('ficha-membresia/',     FichaMembresiaView.as_view(),     name='ficha-membresia'),
    path('fichas-membresia/',    FichasMembresiaView.as_view({'get': 'list'}),
         name='fichas-membresia'),
    path('equipos-trabajo/',     EquiposTrabajoReporteView.as_view(),
         name='reporte-equipos-trabajo'),
]
