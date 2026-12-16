<script setup lang="ts">
import { ApprovalQueue, type Approval } from 'vue-countersign'
import 'vue-countersign/style.css'

function onDecided(approval: Approval) {
  console.log(approval.id, approval.status)
}
</script>

<template>
  <ApprovalQueue endpoint="/approvals" @decided="onDecided" />
</template>
