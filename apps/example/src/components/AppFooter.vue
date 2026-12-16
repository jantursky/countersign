<template>
  <footer class="footer">
    <span>MIT licensed</span>
    <nav aria-label="Author" class="footer__links">
      <a
        href="https://apptiary.com/?utm_source=countersign-demo&utm_medium=referral&utm_campaign=footer"
        target="_blank"
        rel="noopener"
        >Apptiary.com</a
      >
      <a
        href="https://jantursky.com/?utm_source=countersign-demo&utm_medium=referral&utm_campaign=footer"
        target="_blank"
        rel="noopener"
        >JanTursky.com</a
      >
    </nav>
  </footer>
</template>

<style scoped>
.footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 24px;
  padding-top: 16px;
  border-top: 1px solid var(--cs-border);
  color: var(--cs-text-muted);
  font-size: 13px;
}

.footer__links {
  display: flex;
  gap: 24px;
}

a {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--cs-text);
  text-decoration: none;
  transition: color var(--demo-ease);
}

a:hover {
  color: var(--cs-accent);
}
</style>
