use marinara_core::{new_id, AppError, AppResult};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::watch;

const MEMORY_MAINTENANCE_LEASE_TTL: Duration = Duration::from_secs(120);
const MEMORY_CAPTURE_LEASE_TTL: Duration = Duration::from_secs(30);
const BACKGROUND_WORKER_LEASE_TTL: Duration = Duration::from_secs(30);
pub(super) const PENDING_LLM_CANCEL_TTL: Duration = Duration::from_secs(60);
pub(super) const MAX_PENDING_LLM_STREAM_CANCELS: usize = 1024;
const MAX_PENDING_LLM_STREAM_ID_BYTES: usize = 256;

#[derive(Clone, Debug)]
struct LeaseRecord {
    worker_id: String,
    lease_id: String,
    expires_at: Instant,
    active_operations: usize,
    release_requested: bool,
}

#[derive(Clone, Copy)]
struct SingleLeasePolicy {
    ttl: Duration,
    unavailable_code: &'static str,
    unavailable_message: &'static str,
    lost_code: &'static str,
    lost_message: &'static str,
}

const MEMORY_MAINTENANCE_POLICY: SingleLeasePolicy = SingleLeasePolicy {
    ttl: MEMORY_MAINTENANCE_LEASE_TTL,
    unavailable_code: "memory_maintenance_lease_error",
    unavailable_message: "Memory maintenance worker lease is unavailable",
    lost_code: "memory_maintenance_lease_lost",
    lost_message: "Automatic memory maintenance is owned by another runtime",
};

const MEMORY_CAPTURE_POLICY: SingleLeasePolicy = SingleLeasePolicy {
    ttl: MEMORY_CAPTURE_LEASE_TTL,
    unavailable_code: "memory_capture_lease_error",
    unavailable_message: "Memory capture worker lease is unavailable",
    lost_code: "memory_capture_lease_lost",
    lost_message: "Automatic memory capture is owned by another runtime",
};

#[derive(Clone)]
struct SingleLeaseSlot {
    policy: SingleLeasePolicy,
    state: Arc<Mutex<Option<LeaseRecord>>>,
}

impl SingleLeaseSlot {
    fn new(policy: SingleLeasePolicy) -> Self {
        Self {
            policy,
            state: Arc::new(Mutex::new(None)),
        }
    }

    fn unavailable_error(&self) -> AppError {
        AppError::new(
            self.policy.unavailable_code,
            self.policy.unavailable_message,
        )
    }

    fn lost_error(&self) -> AppError {
        AppError::new(self.policy.lost_code, self.policy.lost_message)
    }

    fn acquire(
        &self,
        worker_id: &str,
        lease_id: Option<&str>,
        now: Instant,
    ) -> AppResult<Option<String>> {
        let mut slot = self.state.lock().map_err(|_| self.unavailable_error())?;

        if let Some(requested_lease_id) = lease_id {
            if let Some(current) = slot.as_mut() {
                let expired_and_idle = current.expires_at <= now && current.active_operations == 0;
                if current.worker_id == worker_id
                    && current.lease_id == requested_lease_id
                    && !expired_and_idle
                {
                    current.expires_at = now + self.policy.ttl;
                    current.release_requested = false;
                    return Ok(Some(current.lease_id.clone()));
                }
            }
            return Ok(None);
        }

        if let Some(current) = slot.as_ref() {
            if current.expires_at > now || current.active_operations > 0 {
                return Ok(None);
            }
        }

        let issued_lease_id = new_id();
        *slot = Some(LeaseRecord {
            worker_id: worker_id.to_string(),
            lease_id: issued_lease_id.clone(),
            expires_at: now + self.policy.ttl,
            active_operations: 0,
            release_requested: false,
        });
        Ok(Some(issued_lease_id))
    }

    fn release(&self, worker_id: &str, lease_id: &str) -> AppResult<bool> {
        let mut slot = self.state.lock().map_err(|_| self.unavailable_error())?;
        let should_clear = match slot.as_mut() {
            Some(current) if current.worker_id == worker_id && current.lease_id == lease_id => {
                if current.active_operations == 0 {
                    true
                } else {
                    current.release_requested = true;
                    false
                }
            }
            _ => return Ok(false),
        };
        if should_clear {
            *slot = None;
        }
        Ok(true)
    }

    fn assert_active(&self, lease_id: &str, now: Instant) -> AppResult<()> {
        let slot = self.state.lock().map_err(|_| self.unavailable_error())?;
        let valid = slot
            .as_ref()
            .is_some_and(|current| current.lease_id == lease_id && current.expires_at > now);
        if valid {
            Ok(())
        } else {
            Err(self.lost_error())
        }
    }

    fn with_lease<T>(
        &self,
        lease_id: &str,
        now: Instant,
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        {
            let mut slot = self.state.lock().map_err(|_| self.unavailable_error())?;
            let Some(current) = slot.as_mut() else {
                return Err(self.lost_error());
            };
            if current.lease_id != lease_id || current.expires_at <= now {
                return Err(self.lost_error());
            }
            current.active_operations += 1;
        }

        let _op_guard = SingleLeaseOpGuard {
            state: &self.state,
            lease_id,
        };
        operation()
    }

    #[cfg(test)]
    fn force_expire(&self) {
        if let Ok(mut slot) = self.state.lock() {
            if let Some(current) = slot.as_mut() {
                current.expires_at = Instant::now()
                    .checked_sub(Duration::from_secs(1))
                    .unwrap_or_else(Instant::now);
            }
        }
    }

    #[cfg(test)]
    fn active_operations(&self) -> usize {
        self.state
            .lock()
            .ok()
            .and_then(|slot| slot.as_ref().map(|record| record.active_operations))
            .unwrap_or(0)
    }

    #[cfg(test)]
    fn has_lease(&self) -> bool {
        self.state.lock().ok().is_some_and(|slot| slot.is_some())
    }
}

struct SingleLeaseOpGuard<'a> {
    state: &'a Mutex<Option<LeaseRecord>>,
    lease_id: &'a str,
}

impl Drop for SingleLeaseOpGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut slot) = self.state.lock() {
            let should_clear = match slot.as_mut() {
                Some(current) if current.lease_id == self.lease_id => {
                    current.active_operations = current.active_operations.saturating_sub(1);
                    current.active_operations == 0 && current.release_requested
                }
                _ => false,
            };
            if should_clear {
                *slot = None;
            }
        }
    }
}

#[derive(Clone)]
struct QueueLeaseMap {
    leases: Arc<Mutex<HashMap<String, LeaseRecord>>>,
}

impl QueueLeaseMap {
    fn new() -> Self {
        Self {
            leases: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    fn unavailable_error() -> AppError {
        AppError::new(
            "background_worker_lease_error",
            "Background worker leases are unavailable",
        )
    }

    fn lost_error() -> AppError {
        AppError::new(
            "background_worker_lease_lost",
            "This background queue is owned by another runtime",
        )
    }

    fn acquire(
        &self,
        queue: &str,
        worker_id: &str,
        lease_id: Option<&str>,
        now: Instant,
    ) -> AppResult<Option<String>> {
        let mut leases = self.leases.lock().map_err(|_| Self::unavailable_error())?;

        if let Some(requested_lease_id) = lease_id {
            if let Some(current) = leases.get_mut(queue) {
                let expired_and_idle = current.expires_at <= now && current.active_operations == 0;
                if current.worker_id == worker_id
                    && current.lease_id == requested_lease_id
                    && !current.release_requested
                    && !expired_and_idle
                {
                    current.expires_at = now + BACKGROUND_WORKER_LEASE_TTL;
                    return Ok(Some(current.lease_id.clone()));
                }
            }
            return Ok(None);
        }

        if let Some(current) = leases.get(queue) {
            if current.expires_at > now || current.active_operations > 0 {
                return Ok(None);
            }
        }

        let issued_lease_id = new_id();
        leases.insert(
            queue.to_string(),
            LeaseRecord {
                worker_id: worker_id.to_string(),
                lease_id: issued_lease_id.clone(),
                expires_at: now + BACKGROUND_WORKER_LEASE_TTL,
                active_operations: 0,
                release_requested: false,
            },
        );
        Ok(Some(issued_lease_id))
    }

    fn release(&self, queue: &str, worker_id: &str, lease_id: &str) -> AppResult<bool> {
        let mut leases = self.leases.lock().map_err(|_| Self::unavailable_error())?;
        let should_remove = match leases.get_mut(queue) {
            Some(current) if current.worker_id == worker_id && current.lease_id == lease_id => {
                if current.active_operations == 0 {
                    true
                } else {
                    current.release_requested = true;
                    false
                }
            }
            _ => return Ok(false),
        };
        if should_remove {
            leases.remove(queue);
        }
        Ok(true)
    }

    fn with_lease<T>(
        &self,
        queue: &str,
        lease_id: &str,
        now: Instant,
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        {
            let mut leases = self.leases.lock().map_err(|_| Self::unavailable_error())?;
            let Some(current) = leases.get_mut(queue) else {
                return Err(Self::lost_error());
            };
            if current.lease_id != lease_id
                || current.release_requested
                || current.expires_at <= now
            {
                return Err(Self::lost_error());
            }
            current.active_operations += 1;
        }

        let _op_guard = QueueLeaseOpGuard {
            leases: &self.leases,
            queue,
            lease_id,
        };
        operation()
    }

    #[cfg(test)]
    fn force_expire(&self, queue: &str) {
        if let Ok(mut leases) = self.leases.lock() {
            if let Some(current) = leases.get_mut(queue) {
                current.expires_at = Instant::now()
                    .checked_sub(Duration::from_secs(1))
                    .unwrap_or_else(Instant::now);
            }
        }
    }

    #[cfg(test)]
    fn active_operations(&self, queue: &str) -> usize {
        self.leases
            .lock()
            .ok()
            .and_then(|leases| leases.get(queue).map(|record| record.active_operations))
            .unwrap_or(0)
    }

    #[cfg(test)]
    fn has_lease(&self, queue: &str) -> bool {
        self.leases
            .lock()
            .ok()
            .is_some_and(|leases| leases.contains_key(queue))
    }
}

struct QueueLeaseOpGuard<'a> {
    leases: &'a Mutex<HashMap<String, LeaseRecord>>,
    queue: &'a str,
    lease_id: &'a str,
}

impl Drop for QueueLeaseOpGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut leases) = self.leases.lock() {
            let should_remove = match leases.get_mut(self.queue) {
                Some(current) if current.lease_id == self.lease_id => {
                    current.active_operations = current.active_operations.saturating_sub(1);
                    current.active_operations == 0 && current.release_requested
                }
                _ => false,
            };
            if should_remove {
                leases.remove(self.queue);
            }
        }
    }
}

#[derive(Clone)]
pub(super) struct WorkerLeases {
    memory_maintenance: SingleLeaseSlot,
    memory_capture: SingleLeaseSlot,
    background_workers: QueueLeaseMap,
}

impl WorkerLeases {
    pub(super) fn new() -> Self {
        Self {
            memory_maintenance: SingleLeaseSlot::new(MEMORY_MAINTENANCE_POLICY),
            memory_capture: SingleLeaseSlot::new(MEMORY_CAPTURE_POLICY),
            background_workers: QueueLeaseMap::new(),
        }
    }

    pub(super) fn acquire_memory_maintenance(
        &self,
        worker_id: &str,
        lease_id: Option<&str>,
    ) -> AppResult<Option<String>> {
        self.memory_maintenance
            .acquire(worker_id, lease_id, Instant::now())
    }

    pub(super) fn release_memory_maintenance(
        &self,
        worker_id: &str,
        lease_id: &str,
    ) -> AppResult<bool> {
        self.memory_maintenance.release(worker_id, lease_id)
    }

    pub(super) fn assert_memory_maintenance(&self, lease_id: &str) -> AppResult<()> {
        self.memory_maintenance
            .assert_active(lease_id, Instant::now())
    }

    pub(super) fn with_memory_maintenance<T>(
        &self,
        lease_id: &str,
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        self.memory_maintenance
            .with_lease(lease_id, Instant::now(), operation)
    }

    pub(super) fn acquire_memory_capture(
        &self,
        worker_id: &str,
        lease_id: Option<&str>,
    ) -> AppResult<Option<String>> {
        self.memory_capture
            .acquire(worker_id, lease_id, Instant::now())
    }

    pub(super) fn release_memory_capture(
        &self,
        worker_id: &str,
        lease_id: &str,
    ) -> AppResult<bool> {
        self.memory_capture.release(worker_id, lease_id)
    }

    pub(super) fn with_memory_capture<T>(
        &self,
        lease_id: &str,
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        self.memory_capture
            .with_lease(lease_id, Instant::now(), operation)
    }

    pub(super) fn acquire_background_worker(
        &self,
        queue: &str,
        worker_id: &str,
        lease_id: Option<&str>,
    ) -> AppResult<Option<String>> {
        self.background_workers
            .acquire(queue, worker_id, lease_id, Instant::now())
    }

    pub(super) fn release_background_worker(
        &self,
        queue: &str,
        worker_id: &str,
        lease_id: &str,
    ) -> AppResult<bool> {
        self.background_workers.release(queue, worker_id, lease_id)
    }

    pub(super) fn with_background_worker<T>(
        &self,
        queue: &str,
        lease_id: &str,
        operation: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        self.background_workers
            .with_lease(queue, lease_id, Instant::now(), operation)
    }

    #[cfg(test)]
    pub(super) fn force_expire_memory_maintenance(&self) {
        self.memory_maintenance.force_expire();
    }

    #[cfg(test)]
    pub(super) fn force_expire_memory_capture(&self) {
        self.memory_capture.force_expire();
    }

    #[cfg(test)]
    pub(super) fn force_expire_background_worker(&self, queue: &str) {
        self.background_workers.force_expire(queue);
    }

    #[cfg(test)]
    pub(super) fn memory_maintenance_active_ops(&self) -> usize {
        self.memory_maintenance.active_operations()
    }

    #[cfg(test)]
    pub(super) fn memory_capture_active_ops(&self) -> usize {
        self.memory_capture.active_operations()
    }

    #[cfg(test)]
    pub(super) fn background_worker_active_ops(&self, queue: &str) -> usize {
        self.background_workers.active_operations(queue)
    }

    #[cfg(test)]
    pub(super) fn has_memory_maintenance_lease(&self) -> bool {
        self.memory_maintenance.has_lease()
    }

    #[cfg(test)]
    pub(super) fn has_memory_capture_lease(&self) -> bool {
        self.memory_capture.has_lease()
    }

    #[cfg(test)]
    pub(super) fn has_background_worker_lease(&self, queue: &str) -> bool {
        self.background_workers.has_lease(queue)
    }
}

#[derive(Default)]
struct LlmStreamState {
    active: HashMap<String, watch::Sender<bool>>,
    pending: HashMap<String, Instant>,
}

#[derive(Clone, Default)]
pub(super) struct LlmStreamRegistry {
    state: Arc<Mutex<LlmStreamState>>,
}

impl LlmStreamRegistry {
    fn lock_error() -> AppError {
        AppError::new(
            "llm_stream_cancel_error",
            "LLM stream cancellation registry is unavailable",
        )
    }

    fn prune_pending(pending: &mut HashMap<String, Instant>, now: Instant) {
        pending.retain(|_, created_at| {
            now.saturating_duration_since(*created_at) < PENDING_LLM_CANCEL_TTL
        });
    }

    pub(super) fn register_at(
        &self,
        stream_id: &str,
        now: Instant,
        on_newly_active: impl FnOnce(),
    ) -> AppResult<(watch::Receiver<bool>, bool)> {
        let mut guard = self.state.lock().map_err(|_| Self::lock_error())?;
        Self::prune_pending(&mut guard.pending, now);
        let starts_cancelled = guard.pending.remove(stream_id).is_some();
        let (tx, rx) = watch::channel(starts_cancelled);
        let newly_active = guard.active.insert(stream_id.to_string(), tx).is_none();
        if newly_active {
            on_newly_active();
        }
        Ok((rx, newly_active))
    }

    pub(super) fn unregister(&self, stream_id: &str, on_removed: impl FnOnce()) -> bool {
        let Ok(mut guard) = self.state.lock() else {
            return false;
        };
        guard.pending.remove(stream_id);
        let was_active = guard.active.remove(stream_id).is_some();
        if was_active {
            on_removed();
        }
        was_active
    }

    pub(super) fn cancel_at(&self, stream_id: &str, now: Instant) -> AppResult<bool> {
        let mut guard = self.state.lock().map_err(|_| Self::lock_error())?;
        Self::prune_pending(&mut guard.pending, now);
        if let Some(tx) = guard.active.get(stream_id) {
            let _ = tx.send(true);
            return Ok(true);
        }
        if stream_id.is_empty() || stream_id.len() > MAX_PENDING_LLM_STREAM_ID_BYTES {
            return Ok(false);
        }
        if !guard.pending.contains_key(stream_id)
            && guard.pending.len() >= MAX_PENDING_LLM_STREAM_CANCELS
        {
            if let Some(oldest_key) = guard
                .pending
                .iter()
                .min_by_key(|(_, created_at)| **created_at)
                .map(|(key, _)| key.clone())
            {
                guard.pending.remove(&oldest_key);
            }
        }
        guard.pending.insert(stream_id.to_string(), now);
        Ok(false)
    }

    #[cfg(test)]
    pub(super) fn insert_pending_at(&self, stream_id: &str, created_at: Instant) {
        if let Ok(mut guard) = self.state.lock() {
            guard.pending.insert(stream_id.to_string(), created_at);
        }
    }

    #[cfg(test)]
    pub(super) fn pending_contains(&self, stream_id: &str) -> bool {
        self.state
            .lock()
            .ok()
            .is_some_and(|guard| guard.pending.contains_key(stream_id))
    }

    #[cfg(test)]
    pub(super) fn pending_len(&self) -> usize {
        self.state
            .lock()
            .ok()
            .map(|guard| guard.pending.len())
            .unwrap_or(0)
    }
}
