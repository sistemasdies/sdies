"""
Reportes financieros — usa clase_aptig para clasificar cuentas:
  A = Activo     (códigos 1xxxx)
  P = Pasivo     (códigos 2xxxx)
  T = Patrimonio (códigos 3xxxx)
  I = Ingreso    (códigos 4xxxx)
  G = Gasto      (códigos 5xxxx)
"""
from decimal import Decimal
from django.db.models import Sum
from apps.accounting.models import MoviCont


class ReportService:

    @staticmethod
    def _qs(fecha_desde, fecha_hasta, clase_aptig=None, excluir_cierre=False,
            solo_cuentas=None, solo_centros=None, solo_comprobantes=None):
        qs = MoviCont.objects.filter(
            fecha__gte=fecha_desde,
            fecha__lte=fecha_hasta,
            deleted=False,
        )
        if clase_aptig:
            qs = qs.filter(cuenta__clase_aptig__in=clase_aptig)
        # Alcance por rol (None = sin restricción).
        if solo_cuentas is not None:
            qs = qs.filter(cuenta__codigo__in=solo_cuentas)
        if solo_centros is not None:
            qs = qs.filter(centro_costo__codigo__in=solo_centros)
        if solo_comprobantes is not None:
            qs = qs.filter(cod_comprob__codigo__in=solo_comprobantes)
        if excluir_cierre:
            # Excluye comprobantes de cierre (código empieza por 'z').
            qs = qs.exclude(cod_comprob__codigo__istartswith='z')
        return qs

    @classmethod
    def _saldos_por_clase(cls, fecha_desde, fecha_hasta, clases: list,
                          excluir_cierre=False, solo_cuentas=None, solo_centros=None,
                          solo_comprobantes=None):
        """Saldos por clase con jerarquía (incluye niveles superiores de cuenta).

        Devuelve ``(rows, saldos_hoja)``:
        * ``rows`` incluye renglones para las cuentas padre (1 → 2 → 4 → 6
          dígitos) con su saldo acumulado y ``es_padre`` para distinguirlos.
        * ``saldos_hoja`` son los saldos por cuenta con movimiento (sin
          acumular), usados para calcular los totales sin duplicar.
        """
        from apps.accounting.models import Cuenta
        deb_cre = {}
        for r in (
            cls._qs(fecha_desde, fecha_hasta, clase_aptig=clases,
                    excluir_cierre=excluir_cierre,
                    solo_cuentas=solo_cuentas, solo_centros=solo_centros,
                    solo_comprobantes=solo_comprobantes)
            .values('cuenta__codigo', 'cuenta__naturaleza')
            .annotate(deb=Sum('vr_debitos'), cre=Sum('vr_creditos'))
        ):
            deb_cre[r['cuenta__codigo']] = (
                r['deb'] or Decimal('0'), r['cre'] or Decimal('0'))

        if not deb_cre:
            return [], []

        def _padre(c):
            n = len(c)
            if n == 2: return c[:1]
            if n == 4: return c[:2]
            if n == 6: return c[:4]
            return ''

        all_cods = set(deb_cre)
        for c in list(all_cods):
            p = _padre(c)
            while p:
                all_cods.add(p)
                p = _padre(p)

        hijos = {}
        for c in all_cods:
            p = _padre(c)
            if p:
                hijos.setdefault(p, []).append(c)

        cuentas = {c.codigo: c for c in Cuenta.objects.filter(
            codigo__in=all_cods, deleted=False)}
        _NAT = {'1': 'D', '2': 'C', '3': 'C', '4': 'C', '5': 'D'}
        _CLA = {'1': 'A', '2': 'P', '3': 'T', '4': 'I', '5': 'G'}

        def _desc(c):
            return cuentas[c].descripcion if c in cuentas else f"Código {c}"

        def _nat(c):
            if c in cuentas and cuentas[c].naturaleza:
                return cuentas[c].naturaleza
            return _NAT.get(c[:1], 'D')

        def _clase(c):
            if c in cuentas and cuentas[c].clase_aptig:
                return cuentas[c].clase_aptig
            return _CLA.get(c[:1], '')

        def _nivel(c):
            return {1: 1, 2: 2, 4: 3, 6: 4}.get(len(c), 1)

        def _saldo(deb, cre, nat):
            return (deb - cre) if nat == 'D' else (cre - deb)

        saldos_hoja = [_saldo(deb, cre, _nat(cod))
                       for cod, (deb, cre) in deb_cre.items()]

        rows = []

        # 1) Acumular débitos/créditos de cada nodo (los padres incluyen hijos).
        acum = {}
        def _acumular(cod):
            deb, cre = deb_cre.get(cod, (Decimal('0'), Decimal('0')))
            for h in sorted(hijos.get(cod, [])):
                hd, hc = _acumular(h)
                deb += hd
                cre += hc
            acum[cod] = (deb, cre)
            return deb, cre

        # 2) Emitir en pre-orden: padre antes que sus hijos.
        def _emitir(cod):
            deb, cre = acum[cod]
            ch = hijos.get(cod, [])
            rows.append({
                'codigo': cod,
                'descripcion': _desc(cod),
                'nivel': _nivel(cod),
                'clase': _clase(cod),
                'saldo': _saldo(deb, cre, _nat(cod)),
                'es_padre': bool(ch),
            })
            for h in sorted(ch):
                _emitir(h)

        for raiz in sorted(c for c in all_cods if not _padre(c)):
            _acumular(raiz)
        for raiz in sorted(c for c in all_cods if not _padre(c)):
            _emitir(raiz)

        return rows, saldos_hoja

    @classmethod
    def balance_general(cls, fecha_hasta, solo_cuentas=None, solo_centros=None,
                        solo_comprobantes=None) -> dict:
        """
        Balance General (Estado de Situación Financiera).
        Activos vs Pasivos + Patrimonio + Ingresos - Gastos.
        Los parámetros solo_* limitan los datos al alcance del rol del usuario;
        por ello la ecuación contable puede aparecer descuadrada a propósito.
        """
        import datetime
        fecha_inicio = datetime.date(1900, 1, 1)

        alcance = dict(solo_cuentas=solo_cuentas, solo_centros=solo_centros,
                       solo_comprobantes=solo_comprobantes)
        activos,    a_saldos = cls._saldos_por_clase(fecha_inicio, fecha_hasta, ['A'], **alcance)
        pasivos,    p_saldos = cls._saldos_por_clase(fecha_inicio, fecha_hasta, ['P'], **alcance)
        patrimonio, t_saldos = cls._saldos_por_clase(fecha_inicio, fecha_hasta, ['T'], **alcance)
        ingresos_rows, i_saldos = cls._saldos_por_clase(fecha_inicio, fecha_hasta, ['I'], **alcance)
        gastos_rows,   g_saldos = cls._saldos_por_clase(fecha_inicio, fecha_hasta, ['G'], **alcance)

        total_a = sum(a_saldos)
        total_p = sum(p_saldos)
        total_t = sum(t_saldos)
        ingresos = sum(i_saldos)
        gastos   = sum(abs(g) for g in g_saldos)

        diferencia = total_a - (total_p + total_t + ingresos - gastos)

        return {
            'fecha_hasta':    str(fecha_hasta),
            'activos':        activos,
            'pasivos':        pasivos,
            'patrimonio':     patrimonio,
            'ingresos_rows':  ingresos_rows,
            'gastos_rows':    gastos_rows,
            'total_activos':  total_a,
            'total_pasivos':  total_p,
            'total_patrimonio': total_t,
            'ingresos':       ingresos,
            'gastos':         gastos,
            'ecuacion_ok':    abs(diferencia) < 0.01,
            'diferencia':     diferencia,
        }

    @classmethod
    def estado_resultados(cls, fecha_desde, fecha_hasta, excluir_cierre=False,
                          solo_cuentas=None, solo_centros=None,
                          solo_comprobantes=None) -> dict:
        """
        Estado de Resultados (P&G).
        Ingresos (I) vs Gastos (G).
        Si excluir_cierre=True se omiten los comprobantes de cierre (código 'z...').
        Los parámetros solo_* limitan los datos al alcance del rol del usuario.
        """
        ingresos_rows, i_saldos = cls._saldos_por_clase(
            fecha_desde, fecha_hasta, ['I'], excluir_cierre=excluir_cierre,
            solo_cuentas=solo_cuentas, solo_centros=solo_centros,
            solo_comprobantes=solo_comprobantes)
        gastos_rows, g_saldos = cls._saldos_por_clase(
            fecha_desde, fecha_hasta, ['G'], excluir_cierre=excluir_cierre,
            solo_cuentas=solo_cuentas, solo_centros=solo_centros,
            solo_comprobantes=solo_comprobantes)

        ingresos = sum(i_saldos)
        gastos   = sum(abs(g) for g in g_saldos)
        utilidad = ingresos - gastos

        return {
            'fecha_desde':    str(fecha_desde),
            'fecha_hasta':    str(fecha_hasta),
            'ingresos_rows':  ingresos_rows,
            'gastos_rows':    gastos_rows,
            'ingresos':       ingresos,
            'gastos':         gastos,
            'utilidad':       utilidad,
        }

    @classmethod
    def balance_comprobacion(cls, fecha_desde, fecha_hasta, **kwargs) -> dict:
        """Balance de comprobación — todas las clases."""
        from apps.accounting.services.balance_service import BalanceService
        return BalanceService.balance_comprobacion(fecha_desde, fecha_hasta, **kwargs)