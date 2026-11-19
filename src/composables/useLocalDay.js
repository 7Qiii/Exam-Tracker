import { onMounted, onUnmounted, ref } from "vue";
import { localDateKey } from "../utils/dateRange.js";

export function useLocalDay() {
  const today = ref(localDateKey(new Date()));
  let timer;
  function refresh() {
    window.clearTimeout(timer);
    const now = new Date();
    today.value = localDateKey(now);
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    timer = window.setTimeout(refresh, midnight - now);
  }
  onMounted(() => {
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
  });
  onUnmounted(() => {
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("pageshow", refresh);
  });
  return today;
}
