import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from './components/ui/button';
import { getTodayISO } from './lib/utils';
import {
  AiCfoView,
  fetchAiProviderStatus,
  McpSettingsView,
  pullAndPersistMcpUpdates,
  runCfoStrategicAnalysis,
  syncMcpContextBridge,
} from './modules/ai-cfo';
import { LoginScreen } from './modules/auth/LoginScreen';
import { AppShell } from './modules/core/components/AppShell';
import {
  fetchOwnRole,
  fetchWorkspaceSnapshot,
  recordSecurityEvent,
  seedSandboxExampleStructure,
  type WorkspaceSnapshot,
} from './modules/core/repository';
import { getSupabaseClient, isSupabaseConfigured } from './modules/core/supabase';
import { useBrand } from './modules/core/brand';
import { documentTitle } from './modules/core/brandApi';
import { canManageInstance } from './modules/core/roles';
import { DEFAULT_SECTION, isSectionAllowed, pathFromSection, sectionFromPath, sectionTitle } from './modules/core/routes';
import type { ActiveContext, AppSection, AuthSessionState } from './modules/core/types';
import { CashFlowView } from './modules/core/views/CashFlowView';
import { splitWorkspace, type Space } from './modules/core/workspaceSpace';
import { OverviewView } from './modules/core/views/OverviewView';
import {
  DebtsTaxesView,
  DreView,
  HealthCommandCenterView,
} from './modules/health';
import {
  AutomationCenterView,
  IntegrationsHubView,
  ReceiptCaptureModal,
  ReconciliationView,
} from './modules/integrations';
import { CatalogView } from './modules/products';
import { ProjectsView } from './modules/projects';
import { BrandSettingsView } from './modules/settings/BrandSettingsView';
import { HierarchySettingsView } from './modules/settings/HierarchySettingsView';
import { SecurityAuditView } from './modules/settings/SecurityAuditView';
import { PersonalSettingsView } from './modules/settings/PersonalSettingsView';
import { PrivacyVaultView } from './modules/vault/PrivacyVaultView';

const EMPTY_SNAPSHOT: WorkspaceSnapshot = {
  groups: [],
  companies: [],
  accounts: [],
  vault: [],
  auditLogs: [],
  invitedUsers: [],
  productsServices: [],
  categories: [],
  transactions: [],
  projects: [],
  projectForecastItems: [],
  debts: [],
  debtInstallments: [],
  taxObligations: [],
  aiInsights: [],
  mcpTokens: [],
  mcpCallLogs: [],
};

export default function App(): React.JSX.Element {
  const [session, setSession] = useState<AuthSessionState | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot>(EMPTY_SNAPSHOT);
  // Spec 012: as telas só recebem o recorte da visão; MCP e análise automática são sempre das empresas
  const business = useMemo(() => splitWorkspace(snapshot, 'business'), [snapshot]);
  const [space, setSpace] = useState<Space>(() =>
    typeof window !== 'undefined' && localStorage.getItem('vertice_space') === 'personal' ? 'personal' : 'business'
  );
  const changeSpace = useCallback((next: Space) => {
    setSpace(next);
    localStorage.setItem('vertice_space', next);
    setActiveContext({ scope: 'all_independent' });
  }, []);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);

  const [activeContext, setActiveContext] = useState<ActiveContext>({ scope: 'all_independent' });
  // Seção ativa sincronizada com a URL (spec 002): cada tela tem seu caminho e histórico próprio.
  const [activeSection, setActiveSection] = useState<AppSection>(() =>
    typeof window === 'undefined' ? DEFAULT_SECTION : (sectionFromPath(window.location.pathname) ?? DEFAULT_SECTION)
  );
  const navigate = useCallback((section: AppSection, options?: { replace?: boolean }) => {
    setActiveSection(section);
    const path = pathFromSection(section);
    if (window.location.pathname !== path) {
      if (options?.replace) window.history.replaceState(null, '', path);
      else window.history.pushState(null, '', path);
    }
  }, []);
  // Título da aba: "<Tela> · <Sistema>" com sessão verificada; sem sessão, "<Sistema> — …"
  const { brand } = useBrand();
  const authenticated = Boolean(session?.mfaVerified);
  useEffect(() => {
    document.title = documentTitle(brand.appName, authenticated ? sectionTitle(space, activeSection) : null);
  }, [authenticated, space, activeSection, brand.appName]);
  useEffect(() => {
    // `/` ou caminho desconhecido → Visão Geral, sem criar entrada extra no histórico
    if (!sectionFromPath(window.location.pathname)) {
      window.history.replaceState(null, '', pathFromSection(DEFAULT_SECTION) + window.location.search);
    }
    const handlePopState = () => {
      setActiveSection(sectionFromPath(window.location.pathname) ?? DEFAULT_SECTION);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);
  const [receiptOpen, setReceiptOpen] = useState(false);
  // Retorno do OAuth do Google (/?google=connected|error) → abre a Central de Alertas & Backup
  const [googleReturn] = useState<{ tone: 'success' | 'error'; text: string } | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const flag = params.get('google');
    if (!flag) return null;
    window.history.replaceState(null, '', window.location.pathname);
    return flag === 'connected'
      ? { tone: 'success', text: 'Conta Google conectada. Ative o backup diário e a sincronização da agenda abaixo.' }
      : { tone: 'error', text: `Não foi possível conectar o Google: ${params.get('reason') ?? 'erro desconhecido'}` };
  });
  useEffect(() => {
    if (!googleReturn) return;
    changeSpace('business');
    navigate('automation', { replace: true });
  }, [googleReturn, navigate, changeSpace]);
  const [autoCadence, setAutoCadence] = useState<'manual' | 'daily_open'>(() => {
    if (typeof window === 'undefined') return 'manual';
    return localStorage.getItem('vertice_cfo_cadence') === 'daily_open'
      ? 'daily_open'
      : 'manual';
  });
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('vertice_theme') === 'dark';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem('vertice_theme', isDark ? 'dark' : 'light');
  }, [isDark]);

  // Verifica sessão Supabase existente (AAL2) ao carregar
  useEffect(() => {
    let mounted = true;
    const bootstrapSession = async () => {
      if (!isSupabaseConfigured) {
        if (mounted) setInitializing(false);
        return;
      }

      const supabase = getSupabaseClient();
      if (!supabase) {
        if (mounted) setInitializing(false);
        return;
      }

      const { data } = await supabase.auth.getSession();
      const user = data.session?.user;
      if (!user) {
        if (mounted) setInitializing(false);
        return;
      }

      const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      const { data: factorsData } = await supabase.auth.mfa.listFactors();
      const hasVerifiedTotp = Boolean(factorsData?.totp?.some((f) => f.status === 'verified'));

      if (mounted && hasVerifiedTotp && aalData?.currentLevel === 'aal2') {
        const role = await fetchOwnRole(user.id);
        if (!mounted) return;
        setSession({
          mode: 'supabase',
          userId: user.id,
          email: user.email ?? '',
          fullName: (user.user_metadata?.full_name as string | undefined) ?? 'Titular',
          role,
          mfaEnrolled: true,
          mfaVerified: true,
          aal: 'aal2',
        });
      }
      if (mounted) setInitializing(false);
    };

    void bootstrapSession();
    return () => {
      mounted = false;
    };
  }, []);

  const refreshWorkspace = useCallback(async () => {
    if (!session) return;
    setLoadingData(true);
    setDataError(null);
    try {
      const next = await fetchWorkspaceSnapshot(session.userId, session.email);
      setSnapshot(next);
      setLoaded(true);

      // Reseta contexto caso a entidade selecionada tenha sido excluída
      setActiveContext((prev) => {
        if (prev.scope === 'group' && !next.groups.some((g) => g.id === prev.groupId)) {
          return { scope: 'all_independent' };
        }
        if (prev.scope === 'company' && !next.companies.some((c) => c.id === prev.companyId)) {
          return { scope: 'all_independent' };
        }
        if (prev.scope === 'account' && !next.accounts.some((a) => a.id === prev.accountId)) {
          return { scope: 'all_independent' };
        }
        return prev;
      });
    } catch (err) {
      setDataError(
        err instanceof Error ? err.message : 'Não foi possível carregar os dados do tenant.'
      );
    } finally {
      setLoadingData(false);
    }
  }, [session]);

  useEffect(() => {
    if (session?.mfaVerified) {
      void refreshWorkspace();
    }
  }, [session, refreshWorkspace]);

  const handleChangeAutoCadence = (cadence: 'manual' | 'daily_open') => {
    setAutoCadence(cadence);
    localStorage.setItem('vertice_cfo_cadence', cadence);
  };

  const businessContext = useMemo<ActiveContext>(
    () => (space === 'business' ? activeContext : { scope: 'all_independent' }),
    [space, activeContext]
  );

  // Telas fora da visão Pessoal voltam à Visão Geral; sem perfil, vai para a criação dele
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!session?.mfaVerified) return;
    if (!isSectionAllowed(space, activeSection) || (activeSection === 'brand' && !canManageInstance(session.role))) {
      navigate('overview', { replace: true });
    }
    else if (space === 'personal' && loaded && activeSection !== 'hierarchy' && !snapshot.companies.some((c) => c.kind === 'personal')) {
      navigate('hierarchy', { replace: true });
    }
  }, [session, space, activeSection, loaded, snapshot, navigate]);

  // Ponte MCP: mantém contexto anonimizado e hashes de chaves sincronizados + importa simulações
  useEffect(() => {
    if (!session?.mfaVerified || business.companies.length === 0) return;

    const runSync = async () => {
      try {
        await syncMcpContextBridge({
          tenantId: session.userId,
          workspace: business,
          activeContext: businessContext,
          tokens: snapshot.mcpTokens,
        });
        const imported = await pullAndPersistMcpUpdates({
          tenantId: session.userId,
          userEmail: session.email,
          companies: business.companies,
          productsServices: business.productsServices,
        });
        if (imported > 0) {
          void refreshWorkspace();
        }
      } catch {
        // Falha silenciosa de ponte em segundo plano
      }
    };

    void runSync();
    if (!snapshot.mcpTokens.some((t) => t.is_active)) return;

    const timer = setInterval(() => {
      void runSync();
    }, 15000);
    return () => clearInterval(timer);
  }, [session, snapshot, business, businessContext, refreshWorkspace]);

  // Geração agendada (1x ao dia na abertura) quando configurada pelo usuário
  useEffect(() => {
    if (
      !session?.mfaVerified ||
      autoCadence !== 'daily_open' ||
      business.companies.length === 0
    ) {
      return;
    }

    const today = getTodayISO();
    const lastRunKey = `vertice_cfo_last_run_${session.userId}`;
    if (localStorage.getItem(lastRunKey) === today) return;

    let cancelled = false;
    void fetchAiProviderStatus().then(async (status) => {
      if (cancelled || !status.configured) return;
      localStorage.setItem(lastRunKey, today);
      try {
        await runCfoStrategicAnalysis({
          tenantId: session.userId,
          userEmail: session.email,
          workspace: business,
          activeContext: businessContext,
          regime: 'cash',
        });
        if (!cancelled) {
          void refreshWorkspace();
        }
      } catch {
        // Usuário pode acionar manualmente na tela caso ocorra erro transitório
      }
    });

    return () => {
      cancelled = true;
    };
  }, [session, autoCadence, business, businessContext, refreshWorkspace]);

  const handleLogout = async () => {
    if (session) {
      await recordSecurityEvent(session.userId, session.email, 'auth.logout', 'session');
    }
    if (isSupabaseConfigured) {
      const supabase = getSupabaseClient();
      await supabase?.auth.signOut();
    }
    setSession(null);
    setSnapshot(EMPTY_SNAPSHOT);
    setLoaded(false);
    setActiveContext({ scope: 'all_independent' });
    navigate('overview', { replace: true });
  };

  const handleSeedExample = async () => {
    if (!session) return;
    setSeeding(true);
    try {
      await seedSandboxExampleStructure(session.userId, session.email);
      await refreshWorkspace();
    } finally {
      setSeeding(false);
    }
  };

  if (initializing) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] dark:bg-[#08131D]">
        <p className="text-[14px] text-[#42484C] dark:text-[#9DB0C2]">Verificando sessão segura...</p>
      </div>
    );
  }

  if (!session || !session.mfaVerified) {
    return <LoginScreen onAuthenticated={(authSession) => setSession(authSession)} />;
  }

  const view = space === 'business' ? business : splitWorkspace(snapshot, 'personal');
  // No Pessoal o contexto é sempre o perfil ou uma conta dele
  const profile = space === 'personal' ? view.companies[0] : undefined;
  const viewContext: ActiveContext =
    profile && !(activeContext.scope === 'account' && view.accounts.some((a) => a.id === activeContext.accountId))
      ? { scope: 'company', companyId: profile.id }
      : activeContext;

  return (
    <AppShell
      session={session}
      groups={view.groups}
      companies={view.companies}
      accounts={view.accounts}
      activeContext={viewContext}
      activeSection={activeSection}
      space={space}
      onChangeSpace={changeSpace}
      isDark={isDark}
      onToggleTheme={() => setIsDark((prev) => !prev)}
      onChangeContext={setActiveContext}
      onNavigate={navigate}
      onLogout={handleLogout}
      onOpenReceiptCapture={() => setReceiptOpen(true)}
    >
      <ReceiptCaptureModal
        open={receiptOpen}
        onOpenChange={setReceiptOpen}
        session={session}
        companies={view.companies}
        accounts={view.accounts}
        categories={view.categories}
        productsServices={view.productsServices}
        projects={view.projects}
        vault={snapshot.vault}
        defaultCompanyId={
          viewContext.scope === 'company'
            ? viewContext.companyId
            : viewContext.scope === 'account'
              ? view.accounts.find((a) => a.id === viewContext.accountId)?.company_id ?? null
              : null
        }
        onCreated={refreshWorkspace}
        onOpenManual={() => navigate('transactions')}
      />
      {dataError ? (
        <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] p-6 text-[14px] text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#3B1219] dark:text-[#FCA5A5]">
          <p className="font-semibold">Erro ao consultar registros protegidos por RLS</p>
          <p className="mt-1 text-[12px] opacity-90">{dataError}</p>
          <Button
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() => void refreshWorkspace()}
          >
            Tentar novamente
          </Button>
        </div>
      ) : loadingData && snapshot.companies.length === 0 && snapshot.auditLogs.length === 0 ? (
        <div className="space-y-4">
          <div className="h-24 animate-pulse rounded-[8px] border border-[#E2E8F0] bg-white dark:border-[#1E2F3F] dark:bg-[#0D1A26]" />
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-28 animate-pulse rounded-[8px] border border-[#E2E8F0] bg-white dark:border-[#1E2F3F] dark:bg-[#0D1A26]"
              />
            ))}
          </div>
        </div>
      ) : (
        // Trocar de lado recria a tela: nenhuma escolha de um (conta, filtro) sobra no outro
        <React.Fragment key={space}>
          {activeSection === 'overview' && (
            <OverviewView
              session={session}
              groups={view.groups}
              companies={view.companies}
              accounts={view.accounts}
              productsServices={view.productsServices}
              projects={view.projects}
              transactions={view.transactions}
              vault={snapshot.vault}
              activeContext={viewContext}
              onNavigate={navigate}
              onSeedExample={handleSeedExample}
              seeding={seeding}
            />
          )}

          {activeSection === 'health' && (
            <HealthCommandCenterView
              session={session}
              groups={view.groups}
              companies={view.companies}
              accounts={view.accounts}
              categories={view.categories}
              productsServices={view.productsServices}
              projects={view.projects}
              projectForecastItems={view.projectForecastItems}
              transactions={view.transactions}
              debts={view.debts}
              debtInstallments={view.debtInstallments}
              taxObligations={view.taxObligations}
              vault={snapshot.vault}
              aiInsights={view.aiInsights}
              activeContext={profile ? { scope: 'company', companyId: profile.id } : viewContext}
              onNavigate={navigate}
              onRefresh={refreshWorkspace}
            />
          )}

          {activeSection === 'ai_cfo' && (
            <AiCfoView
              session={session}
              workspace={view}
              aiInsights={view.aiInsights}
              activeContext={viewContext}
              onRefresh={refreshWorkspace}
              onNavigate={navigate}
              autoCadence={autoCadence}
              onChangeAutoCadence={handleChangeAutoCadence}
            />
          )}

          {activeSection === 'dre' && (
            <DreView
              groups={view.groups}
              companies={view.companies}
              accounts={view.accounts}
              categories={view.categories}
              transactions={view.transactions}
              activeContext={viewContext}
              onNavigate={navigate}
            />
          )}

          {activeSection === 'debts_taxes' && (
            <DebtsTaxesView
              session={session}
              companies={view.companies}
              accounts={view.accounts}
              transactions={view.transactions}
              debts={view.debts}
              debtInstallments={view.debtInstallments}
              taxObligations={view.taxObligations}
              activeContext={viewContext}
              onRefresh={refreshWorkspace}
              onNavigate={navigate}
            />
          )}

          {activeSection === 'transactions' && (
            <CashFlowView
              session={session}
              groups={view.groups}
              companies={view.companies}
              accounts={view.accounts}
              categories={view.categories}
              productsServices={view.productsServices}
              projects={view.projects}
              transactions={view.transactions}
              activeContext={viewContext}
              onRefresh={refreshWorkspace}
              onNavigateHierarchy={() => navigate('hierarchy')}
              bothSides={snapshot}
            />
          )}

          {activeSection === 'projects' && (
            <ProjectsView
              session={session}
              groups={view.groups}
              companies={view.companies}
              accounts={view.accounts}
              categories={view.categories}
              productsServices={view.productsServices}
              projects={view.projects}
              forecastItems={view.projectForecastItems}
              transactions={view.transactions}
              activeContext={viewContext}
              onRefresh={refreshWorkspace}
              onNavigateHierarchy={() => navigate('hierarchy')}
            />
          )}

          {activeSection === 'catalog' && (
            <CatalogView
              session={session}
              groups={view.groups}
              companies={view.companies}
              accounts={view.accounts}
              productsServices={view.productsServices}
              activeContext={viewContext}
              onRefresh={refreshWorkspace}
              onNavigateHierarchy={() => navigate('hierarchy')}
            />
          )}

          {activeSection === 'hierarchy' && space === 'personal' && (
            <PersonalSettingsView
              session={session}
              companies={view.companies}
              accounts={view.accounts}
              categories={view.categories}
              transactions={view.transactions}
              onRefresh={refreshWorkspace}
            />
          )}

          {activeSection === 'hierarchy' && space === 'business' && (
            <HierarchySettingsView
              session={session}
              groups={view.groups}
              companies={view.companies}
              accounts={view.accounts}
              transactions={view.transactions}
              categories={view.categories}
              onRefresh={refreshWorkspace}
            />
          )}

          {activeSection === 'vault' && (
            <PrivacyVaultView
              session={session}
              groups={view.groups}
              companies={view.companies}
              accounts={view.accounts}
              productsServices={view.productsServices}
              transactions={view.transactions}
              vault={snapshot.vault}
              onRefresh={refreshWorkspace}
            />
          )}

          {activeSection === 'mcp_settings' && (
            <McpSettingsView
              session={session}
              workspace={view}
              mcpTokens={snapshot.mcpTokens}
              mcpCallLogs={snapshot.mcpCallLogs}
              activeContext={viewContext}
              onRefresh={refreshWorkspace}
              onNavigate={navigate}
            />
          )}

          {activeSection === 'integrations' && (
            <IntegrationsHubView
              session={session}
              companies={view.companies}
              accounts={view.accounts}
              categories={view.categories}
              productsServices={view.productsServices}
              transactions={view.transactions}
              onRefresh={refreshWorkspace}
            />
          )}

          {activeSection === 'reconciliation' && (
            <ReconciliationView
              session={session}
              debts={view.debts}
              debtInstallments={view.debtInstallments}
              companies={view.companies}
              accounts={view.accounts}
              categories={view.categories}
              productsServices={view.productsServices}
              projects={view.projects}
              transactions={view.transactions}
              onRefresh={refreshWorkspace}
              bothSides={snapshot}
            />
          )}

          {activeSection === 'automation' && <AutomationCenterView session={session} initialMessage={googleReturn} />}

          {activeSection === 'brand' && canManageInstance(session.role) && <BrandSettingsView />}

          {activeSection === 'security' && (
            <SecurityAuditView
              session={session}
              auditLogs={snapshot.auditLogs}
              invitedUsers={snapshot.invitedUsers}
              onRefresh={refreshWorkspace}
            />
          )}
        </React.Fragment>
      )}
    </AppShell>
  );
}
