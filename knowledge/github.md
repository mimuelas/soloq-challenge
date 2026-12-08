# GitHub (Pages y Actions)

- Pages: sitio hasta 1 GB, 100 GB de tráfico al mes (límite blando), y el tope de 10 publicaciones por hora no aplica cuando se publica con un workflow propio de Actions, que es el caso. (docs.github.com «GitHub Pages limits», 08/12/2026)
- En un fork público los workflows programados nacen desactivados; se activan en la pestaña Actions, con `gh workflow enable <workflow>` o `PUT /repos/{owner}/{repo}/actions/workflows/{id}/enable`. SIN VERIFICAR que la API quite el aviso «I understand my workflows» de un fork recién creado. (docs.github.com «Disable and enable workflows», 08/12/2026)
- El cron mínimo es de 5 min, se retrasa con carga y solo corre en la rama por defecto; en un repo público se desactiva tras 60 días sin actividad. (docs.github.com «Events that trigger workflows», 08/12/2026)
- Este fork el 08/12/2026: Actions permitidas, 0 workflows activos, sin Pages, sin secretos ni entornos. (`gh api repos/mimuelas/soloq-challenge/...`, 08/12/2026)
- El job `next` de `update.yml` usa el entorno `espera` (temporizador de 20 min) y relanza el workflow. En un repo sin ese entorno configurado GitHub lo crea sin temporizador: relanzaría sin pausa. Por eso el fork lleva la variable `SOLOQ_CHAIN=off`, que apaga cron y cadena. (lectura de `.github/workflows/update.yml`, 08/12/2026)
