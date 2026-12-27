import { useBlockchain } from '@/stores';
import { createRouter, createWebHistory } from 'vue-router';
// @ts-ignore
import routes from '~pages';
import LayoutWrapper from '@/layouts/LayoutWrapper.vue';

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      component: LayoutWrapper,
      children: routes
    }
  ],
});

//update current blockchain
router.beforeEach((to) => {
  const { chain } = to.params;
  if (chain) {
    const blockchain = useBlockchain();
    if (chain !== blockchain.chainName) {
      blockchain.setCurrent(chain.toString());
    }
  }
});

const HIGH_CARDINALITY_DETAIL_PATH_RE = /^\/(?:[^/]+\/)?(?:block|tx)\/.+/i;

function syncRobotsMeta(isNoIndex: boolean) {
  if (typeof document === 'undefined') return;
  const existing = document.head.querySelector('meta[name="robots"][data-explorer-managed="true"]');
  if (isNoIndex) {
    if (existing) {
      existing.setAttribute('content', 'noindex, nofollow');
    } else {
      const meta = document.createElement('meta');
      meta.setAttribute('name', 'robots');
      meta.setAttribute('content', 'noindex, nofollow');
      meta.setAttribute('data-explorer-managed', 'true');
      document.head.appendChild(meta);
    }
  } else if (existing) {
    existing.remove();
  }
}

router.afterEach((to) => {
  const isHistoricalDetail =
    Boolean(to.params.height) ||
    Boolean(to.params.hash) ||
    HIGH_CARDINALITY_DETAIL_PATH_RE.test(to.path);
  syncRobotsMeta(isHistoricalDetail);
});

// Docs: https://router.vuejs.org/guide/advanced/navigation-guards.html#global-before-guards

export default router;
