export default {
  _intentos: 0,
  _sondeando: false,

  ticketId() {
    return appsmith.URL.queryParams.ticketId || appsmith.store.ultimoTicket?.id || '';
  },

  detalle(query, porDefecto) {
    let data = query.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (e) { data = null; }
    }
    return (data && data.detail) || porDefecto;
  },

  esCodigo(query, codigo) {
    return String(query.responseMeta?.statusCode || '').startsWith(String(codigo));
  },

  async ejecutar(query, params = {}) {
    try {
      return await query.run(params);
    } catch (e) {
      if (!this.esCodigo(query, 401)) throw e;
      const r = await RefreshQuery.run();
      await storeValue('accessToken', r.access_token);
      return await query.run(params);
    }
  },

  async alCargar() {
    if (appsmith.mode !== 'EDIT') {
      await Sesion.verificar();
      if (!appsmith.store.accessToken) return;
      if (!this.ticketId()) {
        showAlert('Selecciona o reporta un ticket para revisar su diagnóstico.', 'info');
        return navigateTo('MisTickets');
      }
    }
    if (appsmith.store.accessToken && this.ticketId()) {
      this._intentos = 0;
      await this.cargar();
      if (TicketQuery.data?.status === 'OPEN') {
        this.iniciarSondeo();
      }
    }
  },

  async cargar() {
    const id = this.ticketId();
    if (!id) return;
    try {
      await this.ejecutar(TicketQuery, { id });
    } catch (e) {
      if (this.esCodigo(TicketQuery, 401)) {
        clearInterval('sondeoAutoservicio');
        return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      }
      showAlert(this.detalle(TicketQuery, 'No pudimos cargar el diagnóstico del incidente.'), 'error');
      return navigateTo('MisTickets');
    }
  },

  iniciarSondeo() {
    clearInterval('sondeoAutoservicio');
    if (!appsmith.store.accessToken || !this.ticketId()) return;
    setInterval(() => DiagnosticoAuto.sondear(), 2500, 'sondeoAutoservicio');
  },

  async sondear() {
    if (!appsmith.store.accessToken || !this.ticketId()) {
      clearInterval('sondeoAutoservicio');
      return;
    }
    if (this._sondeando) return;
    this._sondeando = true;
    try {
      this._intentos = (this._intentos || 0) + 1;
      if (this._intentos > 8) {
        clearInterval('sondeoAutoservicio');
        return;
      }
      await this.ejecutar(TicketQuery, { id: this.ticketId() });
      const st = TicketQuery.data?.status;
      if ((st && st !== 'OPEN') || this._intentos >= 8) {
        clearInterval('sondeoAutoservicio');
      }
    } catch (e) {
      if (this.esCodigo(TicketQuery, 401)) {
        clearInterval('sondeoAutoservicio');
        await Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      }
    } finally {
      this._sondeando = false;
    }
  },

  esAnalizando() {
    const t = TicketQuery.data;
    return (!t || t.status === 'OPEN') && (this._intentos || 0) < 8;
  },

  tieneRecomendacion() {
    const t = TicketQuery.data;
    return t?.status === 'SELF_SERVICE_PROPOSED' && !!t?.self_service_recommendation;
  },

  esDerivado() {
    return !this.esAnalizando() && !this.tieneRecomendacion();
  },

  recomendacion() {
    return TicketQuery.data?.self_service_recommendation || null;
  },

  etiquetaEstado(st) {
    return {
      OPEN: 'Abierto (en análisis)',
      SELF_SERVICE_PROPOSED: 'Solución de autoservicio propuesta',
      PENDING_ASSIGNMENT: 'En espera de un analista',
      ASSIGNED_L1: 'En atención (Nivel 1)',
      ESCALATED_L2: 'Escalado a Nivel 2',
      RESOLVED: 'Resuelto',
      CLOSED: 'Cerrado',
      REOPENED: 'Reabierto',
    }[st] || st || 'En proceso';
  },

  badgeCoincidencia() {
    const r = this.recomendacion();
    if (!r) return '';
    const etiqueta = r.confidence_label || 'Alta coincidencia';
    return r.match_percentage != null ? `${etiqueta} · ${r.match_percentage}%` : etiqueta;
  },

  pasosHtml() {
    const pasos = this.recomendacion()?.steps || [];
    if (!pasos.length) return 'No se detallaron pasos adicionales.';
    return '<b>Pasos sugeridos:</b><br/>' + pasos.map((s, i) => `${i + 1}. ${s}`).join('<br/>');
  },

  fuentesHtml() {
    const fuentes = this.recomendacion()?.sources || [];
    if (!fuentes.length) return '';
    return '<b>Fuentes oficiales consultadas:</b><br/>' + fuentes.map(f => `[${f.reference}] ${f.document_title} — ${f.citation}`).join('<br/>');
  },

  mensajeDerivado() {
    const t = TicketQuery.data;
    if (!t) return 'Tu incidente fue derivado a nuestro equipo de soporte para revisión personalizada.';
    if (t.status === 'ASSIGNED_L1' && t.assigned_analyst_name) {
      return `Tu incidente fue asignado directamente a ${t.assigned_analyst_name} para atención personalizada. Puedes seguir el avance y conversar desde el detalle del ticket.`;
    }
    if (t.status === 'PENDING_ASSIGNMENT') {
      return 'Tu incidente requiere revisión de un especialista y ya se encuentra en la cola de atención de soporte.';
    }
    if (t.status === 'OPEN') {
      return 'El análisis inicial está tomando unos segundos adicionales. Puedes consultar el detalle del ticket para seguir su estado.';
    }
    return `Estado actual: ${this.etiquetaEstado(t.status)}. Puedes revisar toda la información desde el detalle del ticket.`;
  },

  async aceptar() {
    const id = this.ticketId();
    if (!id) return;
    clearInterval('sondeoAutoservicio');
    try {
      await this.ejecutar(AceptarAutoservicioQuery, { id });
      showAlert('¡Excelente! Tu incidente quedó resuelto por autoservicio.', 'success');
      navigateTo('DetalleTicket', { ticketId: id }, 'SAME_WINDOW');
    } catch (e) {
      if (this.esCodigo(AceptarAutoservicioQuery, 401)) {
        return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      }
      showAlert(this.detalle(AceptarAutoservicioQuery, 'No pudimos confirmar la solución de autoservicio.'), 'error');
    }
  },

  async rechazar() {
    const id = this.ticketId();
    if (!id) return;
    const motivo = (InputMotivoRechazo.text || '').trim();
    if (motivo.length > 500) {
      showAlert('El motivo opcional no puede superar los 500 caracteres.', 'warning');
      return;
    }
    clearInterval('sondeoAutoservicio');
    try {
      await this.ejecutar(RechazarAutoservicioQuery, { id, body: { reason: motivo || null } });
      showAlert('Derivamos tu incidente a un analista de soporte.', 'info');
      navigateTo('DetalleTicket', { ticketId: id }, 'SAME_WINDOW');
    } catch (e) {
      if (this.esCodigo(RechazarAutoservicioQuery, 401)) {
        return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      }
      showAlert(this.detalle(RechazarAutoservicioQuery, 'No pudimos derivar el incidente a un analista.'), 'error');
    }
  },

  irADetalle() {
    clearInterval('sondeoAutoservicio');
    const id = this.ticketId();
    if (!id) return navigateTo('MisTickets', {}, 'SAME_WINDOW');
    navigateTo('DetalleTicket', { ticketId: id }, 'SAME_WINDOW');
  },

  async irAReportar() {
    clearInterval('sondeoAutoservicio');
    await removeValue('ultimoTicket');
    navigateTo('ReportarProblema', {}, 'SAME_WINDOW');
  },
};