import { useCallback, useEffect, useMemo, useState } from 'react';
import { AU_TIMEZONE } from '../../../shared/formatters';
import { KSBM_CLOUD_SYNC_EVENT } from '../../../shared/supabaseSync';
import { StoreSocialApiClient } from '../services/storeSocialApi';
import type {
  Asset,
  AuditLog,
  BusinessConfig,
  FbPostSummary,
  Folder,
  ModuleViewId,
  NightQueueConfig,
  NightQueuePost,
  NightQueueSnapshot,
  Notification,
  Product,
  Schedule,
  Settings,
  SocialServerStatus,
  StaffProfile,
  Template,
  ToastMessage,
  TokenUsageLog,
  WatermarkCorner,
} from '../types';
import { computeFbPostSummary, resolveFbPostPermissions } from '../utils/mediaUtils';

interface UseStoreSocialModuleOptions {
  currentUser: StaffProfile | null;
  businessConfig: BusinessConfig;
  onUpdateBusinessConfig?: (next: BusinessConfig) => void;
  onNavigateView?: (view: ModuleViewId) => void;
  onSummaryChange?: (summary: FbPostSummary) => void;
}

export function useStoreSocialModule({
  currentUser,
  businessConfig,
  onUpdateBusinessConfig,
  onNavigateView,
  onSummaryChange,
}: UseStoreSocialModuleOptions) {
  const api = useMemo(
    () => new StoreSocialApiClient({ currentUser, businessConfig }),
    [currentUser, businessConfig]
  );

  const permissions = useMemo(() => resolveFbPostPermissions(currentUser), [currentUser]);

  const [products, setProducts] = useState<Product[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [tokenLogs, setTokenLogs] = useState<TokenUsageLog[]>([]);
  const [serverStatus, setServerStatus] = useState<SocialServerStatus | null>(null);
  const [nightQueue, setNightQueue] = useState<NightQueueSnapshot | null>(null);
  const [isRunningNightQueue, setIsRunningNightQueue] = useState(false);
  const [dataLoading, setDataLoading] = useState<boolean>(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const refreshNightQueue = useCallback(async () => {
    try {
      const snap = await api.getNightQueue();
      setNightQueue(snap);
    } catch {
      // Non-fatal if server unavailable momentarily
    }
  }, [api]);

  const refreshServerStatus = useCallback(async () => {
    try {
      const status = await api.getServerStatus();
      setServerStatus(status);
    } catch {
      setServerStatus(null);
    }
  }, [api]);

  const addToast = useCallback(
    (message: string, type: 'success' | 'error' | 'info' = 'success') => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, type, message }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const mergeBusinessConfigWithSettings = useCallback(
    (fetched: Settings): Settings => ({
      ...fetched,
      storeName: businessConfig.storeName || fetched.storeName,
      address: businessConfig.address || fetched.address,
      phone: businessConfig.phone || fetched.phone,
      email: businessConfig.email || fetched.email,
      website: businessConfig.website || fetched.website,
      openingHours: businessConfig.operatingHours || fetched.openingHours,
      storeDescription: businessConfig.storeDescription || fetched.storeDescription,
      defaultCTA: businessConfig.socialIntegration.defaultCTA || fetched.defaultCTA,
      defaultSignature:
        businessConfig.socialIntegration.defaultSignature || fetched.defaultSignature,
      approvalWorkflow:
        businessConfig.socialIntegration.approvalWorkflow || fetched.approvalWorkflow,
      fbAppId: businessConfig.socialIntegration.fbAppId ?? fetched.fbAppId,
      fbPageId: businessConfig.socialIntegration.fbPageId ?? fetched.fbPageId,
      igAccountId: businessConfig.socialIntegration.igAccountId ?? fetched.igAccountId,
    }),
    [businessConfig]
  );

  useEffect(() => {
    setSettings((prev) => {
      if (!prev) return prev;
      const next = mergeBusinessConfigWithSettings(prev);
      return JSON.stringify(next) === JSON.stringify(prev) ? prev : next;
    });
  }, [mergeBusinessConfigWithSettings]);

  const fetchInitialData = useCallback(async () => {
    setDataLoading(true);
    try {
      const [prodRes, schedRes, tempRes, logRes, notifRes, setRes, foldRes, tokenRes] =
        await Promise.all([
          api.getProducts(),
          api.getSchedules(),
          api.getTemplates(),
          api.getLogs(),
          api.getNotifications(),
          api.getSettings(),
          api.getFolders(),
          api.getTokenUsage(),
        ]);

      setProducts(prodRes);
      setSchedules(schedRes);
      setTemplates(tempRes);
      setLogs(logRes);
      setNotifications(notifRes);
      setSettings(mergeBusinessConfigWithSettings(setRes));
      setFolders(foldRes);
      setTokenLogs(tokenRes);
    } catch (e) {
      console.error('Failed to load StoreSocial module data', e);
      addToast('Failed to sync StoreSocial module data.', 'error');
    } finally {
      setDataLoading(false);
    }
  }, [api, addToast, mergeBusinessConfigWithSettings]);

  useEffect(() => {
    fetchInitialData();
    void refreshServerStatus();
    void refreshNightQueue();
  }, [fetchInitialData, refreshServerStatus, refreshNightQueue]);

  useEffect(() => {
    const handleCloudSync = (event: Event) => {
      const detail = (event as CustomEvent<{ target?: string }>).detail;
      if (detail?.target === 'fb_posts' || detail?.target === 'all') {
        void fetchInitialData();
      }
    };
    window.addEventListener(KSBM_CLOUD_SYNC_EVENT, handleCloudSync);
    return () => window.removeEventListener(KSBM_CLOUD_SYNC_EVENT, handleCloudSync);
  }, [fetchInitialData]);

  const timeZone = businessConfig.timezone || AU_TIMEZONE;
  const hour12 = businessConfig.timeFormat !== '24h';

  const summary = useMemo(
    () => computeFbPostSummary(products, schedules, timeZone, hour12),
    [products, schedules, timeZone, hour12]
  );

  useEffect(() => {
    onSummaryChange?.(summary);
  }, [summary, onSummaryChange]);

  const handleProductUpload = useCallback(
    async (name: string, imageUrl: string, category: string, mediaType?: 'image' | 'video') => {
      if (!permissions.canUpload) {
        addToast('You do not have permission to upload products.', 'error');
        return;
      }
      try {
        const data = await api.uploadProduct({ name, imageUrl, category, mediaType });
        if (data.success) {
          setProducts((prev) => [data.product, ...prev]);
          addToast(`Asset uploaded successfully to ${category}!`, 'success');
          fetchInitialData();
        }
      } catch {
        addToast('Media upload failed.', 'error');
      }
    },
    [api, permissions.canUpload, addToast, fetchInitialData]
  );

  const handleImportAssetToStudio = useCallback(
    async (asset: Asset) => {
      if (!permissions.canUpload) {
        addToast('You do not have permission to import assets into Product Studio.', 'error');
        return;
      }
      try {
        const folder = folders.find((f) => f.id === asset.folderId);
        const folderContext = folder ? `From Vault: ${folder.name}` : 'Convenience Store Promotions';
        const data = await api.uploadProduct({
          name: asset.name,
          imageUrl: asset.imageUrl,
          category: folderContext,
          mediaType: asset.mediaType,
        });
        if (data.success) {
          setProducts((prev) => [data.product, ...prev]);
          addToast(`Asset "${asset.name}" imported into Product Studio!`, 'success');
          fetchInitialData();
          onNavigateView?.('upload');
        }
      } catch {
        addToast('Failed to import asset.', 'error');
      }
    },
    [api, folders, permissions.canUpload, addToast, fetchInitialData, onNavigateView]
  );

  const handleProductUploadAutomated = useCallback(
    async (
      imageUrl: string,
      category: string,
      mediaType: 'image' | 'video',
      date: string,
      time: string,
      platform: 'Facebook' | 'Instagram' | 'Both',
      extraNotes?: string
    ) => {
      if (!permissions.canUpload) {
        addToast('You do not have permission to queue automated campaigns.', 'error');
        return;
      }
      try {
        const data = await api.uploadAutomatedCampaign({
          imageUrl,
          category,
          mediaType,
          date,
          time,
          platform,
          extraNotes,
        });
        if (data.success) {
          setProducts((prev) => [data.product, ...prev]);
          addToast('Automated campaign queued successfully!', 'success');
          fetchInitialData();
        }
      } catch {
        addToast('Automated campaign upload failed.', 'error');
      }
    },
    [api, permissions.canUpload, addToast, fetchInitialData]
  );

  const handleApproveAutomation = useCallback(
    async (productId: string) => {
      if (!permissions.canApprove) {
        addToast('Manager approval permission is required to approve campaigns.', 'error');
        return;
      }
      try {
        const data = await api.approveAutomation(productId);
        if (data.success) {
          addToast('Draft Campaign Approved & Scheduled successfully!', 'success');
          fetchInitialData();
        }
      } catch {
        addToast('Failed to approve campaign.', 'error');
      }
    },
    [api, permissions.canApprove, addToast, fetchInitialData]
  );

  const handleProductUpdate = useCallback(
    async (productId: string, updates: Partial<Product>) => {
      if (!permissions.canEdit) {
        addToast('You do not have permission to edit products.', 'error');
        return;
      }
      try {
        await api.updateProduct(productId, updates);
        setProducts((prev) => prev.map((p) => (p.id === productId ? { ...p, ...updates } : p)));
        addToast('Product spec updated successfully.');
      } catch {
        addToast('Failed to modify product.', 'error');
      }
    },
    [api, permissions.canEdit, addToast]
  );

  const handleProductDelete = useCallback(
    async (productId: string) => {
      if (!permissions.canDelete) {
        addToast('You do not have permission to delete products.', 'error');
        return;
      }
      try {
        await api.deleteProduct(productId);
        setProducts((prev) => prev.filter((p) => p.id !== productId));
        addToast('Product asset deleted permanently.', 'info');
        fetchInitialData();
      } catch {
        addToast('Failed to delete product.', 'error');
      }
    },
    [api, permissions.canDelete, addToast, fetchInitialData]
  );

  const handleCreateTemplate = useCallback(
    async (
      type: 'content' | 'hashtag',
      title: string,
      content: string,
      alwaysUseAutomated?: boolean
    ) => {
      if (!permissions.canManageSettings) {
        addToast('Admin permission required to create templates.', 'error');
        return;
      }
      try {
        const data = await api.createTemplate({ type, title, content, alwaysUseAutomated });
        if (data.success) {
          setTemplates((prev) => [...prev, data.template]);
          addToast('Template added to your library.', 'success');
          fetchInitialData();
        }
      } catch {
        addToast('Failed to create template.', 'error');
      }
    },
    [api, permissions.canManageSettings, addToast, fetchInitialData]
  );

  const handleUpdateTemplate = useCallback(
    async (templateId: string, updates: Partial<Template>) => {
      if (!permissions.canManageSettings) {
        addToast('Admin permission required to edit templates.', 'error');
        return;
      }
      try {
        await api.updateTemplate(templateId, updates);
        setTemplates((prev) =>
          prev.map((t) => (t.id === templateId ? { ...t, ...updates } : t))
        );
        addToast('Template updated successfully.', 'success');
        fetchInitialData();
      } catch {
        addToast('Failed to update template.', 'error');
      }
    },
    [api, permissions.canManageSettings, addToast, fetchInitialData]
  );

  const handleDeleteTemplate = useCallback(
    async (templateId: string) => {
      if (!permissions.canManageSettings) {
        addToast('Admin permission required to delete templates.', 'error');
        return;
      }
      try {
        await api.deleteTemplate(templateId);
        setTemplates((prev) => prev.filter((t) => t.id !== templateId));
        addToast('Template removed.', 'info');
      } catch {
        addToast('Failed to delete template.', 'error');
      }
    },
    [api, permissions.canManageSettings, addToast]
  );

  const handlePublishNow = useCallback(
    async (postData: {
      productId: string;
      platform: string;
      caption: string;
      hashtags: string[];
      imageUrl: string;
      mediaType?: 'image' | 'video';
    }) => {
      if (!permissions.canPublish) {
        addToast('Direct publishing permission is required to post immediately.', 'error');
        return;
      }
      try {
        const data = await api.publishNow(postData);
        if (data.dryRun) {
          addToast(
            data.message || 'Dry Run Mode: post saved locally (Meta secrets not configured).',
            'info'
          );
          fetchInitialData();
          return data;
        }
        if (data.success) {
          addToast(
            data.partial
              ? 'Published to one channel — check audit log for the other channel.'
              : `Published live to ${postData.platform}!`,
            data.partial ? 'info' : 'success'
          );
          fetchInitialData();
          return data;
        }
        addToast(data.error || 'Live publish failed.', 'error');
        return data;
      } catch (err) {
        addToast(err instanceof Error ? err.message : 'Direct publish failed.', 'error');
      }
    },
    [api, permissions.canPublish, addToast, fetchInitialData]
  );

  const handleSchedulePost = useCallback(
    async (schedData: {
      productId: string;
      date: string;
      time: string;
      platform: 'Facebook' | 'Instagram' | 'Both';
    }) => {
      if (!permissions.canEdit) {
        addToast('Permission denied to schedule posts.', 'error');
        return;
      }
      try {
        const data = await api.createSchedule(schedData);
        if (data.success) {
          addToast('Social post scheduled successfully!', 'success');
          fetchInitialData();
          return data;
        }
      } catch {
        addToast('Scheduling queue failed.', 'error');
      }
    },
    [api, permissions.canEdit, addToast, fetchInitialData]
  );

  const handleDeleteSchedule = useCallback(
    async (scheduleId: string) => {
      if (!permissions.canDelete) {
        addToast('Permission denied to cancel scheduled posts.', 'error');
        return;
      }
      try {
        await api.deleteSchedule(scheduleId);
        setSchedules((prev) => prev.filter((s) => s.id !== scheduleId));
        addToast('Scheduled post removed from queue.', 'info');
        fetchInitialData();
      } catch {
        addToast('Failed to clear schedule.', 'error');
      }
    },
    [api, permissions.canDelete, addToast, fetchInitialData]
  );

  const handleReschedule = useCallback(
    async (scheduleId: string, newDate: string, newTime: string) => {
      if (!permissions.canEdit) {
        addToast('Permission denied to reschedule posts.', 'error');
        return;
      }
      const schedObj = schedules.find((s) => s.id === scheduleId);
      if (schedObj) {
        await handleDeleteSchedule(scheduleId);
        await handleSchedulePost({
          productId: schedObj.productId,
          date: newDate,
          time: newTime,
          platform: schedObj.platform,
        });
        addToast('Schedule date/time updated.');
      }
    },
    [schedules, permissions.canEdit, handleDeleteSchedule, handleSchedulePost, addToast]
  );

  const handleUpdateSettings = useCallback(
    async (updates: Partial<Settings>) => {
      if (!permissions.canManageSettings) {
        addToast('Admin permission required to modify module settings.', 'error');
        return;
      }
      try {
        const data = await api.updateSettings(updates);
        if (data.success) {
          if (
            onUpdateBusinessConfig &&
            (updates.defaultCTA !== undefined ||
              updates.defaultSignature !== undefined ||
              updates.approvalWorkflow !== undefined)
          ) {
            onUpdateBusinessConfig({
              ...businessConfig,
              socialIntegration: {
                ...businessConfig.socialIntegration,
                defaultCTA: updates.defaultCTA ?? businessConfig.socialIntegration.defaultCTA,
                defaultSignature:
                  updates.defaultSignature ?? businessConfig.socialIntegration.defaultSignature,
                approvalWorkflow:
                  updates.approvalWorkflow ?? businessConfig.socialIntegration.approvalWorkflow,
              },
            });
          }
          setSettings(mergeBusinessConfigWithSettings(data.settings));
          addToast('StoreSocial preferences saved.');
        }
      } catch {
        addToast('Failed to save settings.', 'error');
      }
    },
    [
      api,
      permissions.canManageSettings,
      onUpdateBusinessConfig,
      businessConfig,
      mergeBusinessConfigWithSettings,
      addToast,
    ]
  );

  const handleClearLogs = useCallback(async () => {
    if (!permissions.canManageSettings) {
      addToast('Admin permission required to clear audit logs.', 'error');
      return;
    }
    try {
      await api.clearLogs();
      setLogs([]);
      addToast('Audit logs cleared.', 'info');
    } catch {
      addToast('Failed to clear logs.', 'error');
    }
  }, [api, permissions.canManageSettings, addToast]);

  const handleClearTokenLogs = useCallback(async () => {
    if (!permissions.canManageSettings) {
      addToast('Admin permission required to clear token usage logs.', 'error');
      return;
    }
    try {
      await api.clearTokenLogs();
      setTokenLogs([]);
      addToast('AI token usage logs cleared.', 'info');
    } catch {
      addToast('Failed to clear token logs.', 'error');
    }
  }, [api, permissions.canManageSettings, addToast]);

  const handleEnqueueNightQueue = useCallback(
    async (input: {
      imageUrl: string;
      productName?: string;
      brand?: string;
      flavor?: string;
      price?: string;
      promoMessage?: string;
      category?: string;
      platform?: 'Facebook' | 'Instagram' | 'Both';
      useLogo?: boolean;
      scheduledDate?: string;
      scheduledTime?: string;
    }) => {
      if (!permissions.canUpload) {
        addToast('You do not have permission to queue posts.', 'error');
        return null;
      }
      try {
        const wm = settings?.logoWatermark;
        const res = await api.enqueueNightQueue({
          ...input,
          logoUrl: input.useLogo !== false ? wm?.logoUrl : undefined,
          logoCorner: (wm?.corner || 'BR') as WatermarkCorner,
          logoSizePercent: wm?.sizePercent ?? 18,
          logoOpacity: wm?.opacity ?? 0.9,
          storeName: settings?.storeName || businessConfig.storeName || 'Kwik Stop',
          storeAddress: settings?.address || businessConfig.address || '92 Queens Rd, Hermit Park QLD 4812',
          defaultCTA: settings?.defaultCTA || businessConfig.socialIntegration.defaultCTA,
        });
        await refreshNightQueue();
        addToast(
          `Saved "${res.item.productName}" to Night Queue (${res.counts.queued} waiting for AI generation).`,
          'success'
        );
        return res.item;
      } catch (err) {
        addToast(err instanceof Error ? err.message : 'Failed to queue post for night AI.', 'error');
        return null;
      }
    },
    [api, permissions.canUpload, settings, businessConfig, refreshNightQueue, addToast]
  );

  const handleRunNightQueueNow = useCallback(
    async (options?: { maxItems?: number; postId?: string }) => {
      setIsRunningNightQueue(true);
      try {
        const res = await api.runNightQueueNow(options);
        if (res.snapshot) setNightQueue(res.snapshot);
        if (res.skipped) {
          addToast(res.reason || 'Night Queue worker is already running.', 'info');
        } else if (res.processed === 0) {
          addToast('No queued items waiting for AI generation.', 'info');
        } else {
          addToast(
            `Night Queue processed ${res.processed}: ${res.succeeded} ready for approval, ${res.failed} failed/retrying.`,
            res.failed > 0 && res.succeeded === 0 ? 'error' : 'success'
          );
        }
        return res;
      } catch (err) {
        addToast(err instanceof Error ? err.message : 'Failed to run Night Queue.', 'error');
        return null;
      } finally {
        setIsRunningNightQueue(false);
      }
    },
    [api, addToast]
  );

  const handleUpdateNightQueueConfig = useCallback(
    async (updates: Partial<NightQueueConfig>) => {
      if (!permissions.canManageSettings) {
        addToast('Admin permission required to update Night Window settings.', 'error');
        return;
      }
      try {
        await api.updateNightQueueConfig(updates);
        await refreshNightQueue();
        addToast('Night Generation Window saved.', 'success');
      } catch (err) {
        addToast(err instanceof Error ? err.message : 'Failed to save Night Window.', 'error');
      }
    },
    [api, permissions.canManageSettings, refreshNightQueue, addToast]
  );

  const handleUpdateNightQueuePost = useCallback(
    async (
      id: string,
      updates: Partial<
        Pick<
          NightQueuePost,
          | 'caption'
          | 'hashtags'
          | 'finalImageUrl'
          | 'platform'
          | 'price'
          | 'promoMessage'
          | 'headline'
          | 'status'
          | 'scheduledDate'
          | 'scheduledTime'
          | 'scheduledAt'
          | 'useLogo'
        >
      >
    ) => {
      try {
        await api.updateNightQueuePost(id, updates);
        await refreshNightQueue();
        addToast(
          updates.status === 'scheduled' ? 'Post approved & scheduled!' : 'Draft updated.',
          'success'
        );
      } catch (err) {
        addToast(err instanceof Error ? err.message : 'Could not update queued post.', 'error');
      }
    },
    [api, refreshNightQueue, addToast]
  );

  const handleApproveAndPostNightQueue = useCallback(
    async (id: string) => {
      try {
        const res = await api.approveAndPostNightQueue(id);
        await refreshNightQueue();
        if (res.dryRun) {
          addToast(res.message, 'info');
        } else if (res.success) {
          addToast(res.message, 'success');
        } else {
          addToast(res.error || res.message, 'error');
        }
        return res;
      } catch (err) {
        addToast(err instanceof Error ? err.message : 'Approve & Post failed.', 'error');
        return null;
      }
    },
    [api, refreshNightQueue, addToast]
  );

  const handleRegenerateNightQueuePost = useCallback(
    async (id: string, runNow = false) => {
      if (runNow) setIsRunningNightQueue(true);
      try {
        await api.regenerateNightQueuePost(id, runNow);
        await refreshNightQueue();
        addToast(
          runNow ? 'Post regenerated and ready for approval.' : 'Post pushed back to Night Queue.',
          'success'
        );
      } catch (err) {
        addToast(err instanceof Error ? err.message : 'Failed to regenerate post.', 'error');
      } finally {
        if (runNow) setIsRunningNightQueue(false);
      }
    },
    [api, refreshNightQueue, addToast]
  );

  const handleDeleteNightQueuePost = useCallback(
    async (id: string) => {
      try {
        await api.deleteNightQueuePost(id);
        await refreshNightQueue();
        addToast('Queue item deleted.', 'info');
      } catch (err) {
        addToast(err instanceof Error ? err.message : 'Failed to delete item.', 'error');
      }
    },
    [api, refreshNightQueue, addToast]
  );

  return {
    api,
    permissions,
    summary,
    products,
    schedules,
    templates,
    logs,
    notifications,
    settings,
    folders,
    tokenLogs,
    serverStatus,
    refreshServerStatus,
    nightQueue,
    refreshNightQueue,
    isRunningNightQueue,
    dataLoading,
    toasts,
    addToast,
    fetchInitialData,
    handleProductUpload,
    handleImportAssetToStudio,
    handleProductUploadAutomated,
    handleApproveAutomation,
    handleProductUpdate,
    handleProductDelete,
    handleCreateTemplate,
    handleUpdateTemplate,
    handleDeleteTemplate,
    handlePublishNow,
    handleSchedulePost,
    handleDeleteSchedule,
    handleReschedule,
    handleUpdateSettings,
    handleEnqueueNightQueue,
    handleRunNightQueueNow,
    handleUpdateNightQueueConfig,
    handleUpdateNightQueuePost,
    handleApproveAndPostNightQueue,
    handleRegenerateNightQueuePost,
    handleDeleteNightQueuePost,
    handleTestGemini: () => api.testGemini(),
    handleTestFacebook: () => api.testFacebook(),
    handleTestInstagram: () => api.testInstagram(),
    handleClearLogs,
    handleClearTokenLogs,
  };
}
