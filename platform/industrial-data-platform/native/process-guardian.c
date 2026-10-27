/* Linux per-job process custody. No capabilities or privileged daemon API.
 * The guardian remains outside the child's inherited seccomp restrictions and
 * reaps every adopted descendant before attesting that the job has stopped.
 * Container PID, network, filesystem and resource isolation remain necessary.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <dirent.h>
#include <fcntl.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/sched.h>
#include <linux/seccomp.h>
#include <signal.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/syscall.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#define STATUS_FD 3
#define CLEANUP_LIMIT_MS 500
#define MAX_DIRECT_CHILDREN 4096
#define GUARDIAN_CONTRACT "pilot.process-guardian.v1"

static volatile sig_atomic_t stopping = 0;
static struct sock_filter filters[256];
static unsigned short filter_count = 0;
static void stop_handler(int value) { (void)value; stopping = 1; }
static int64_t milliseconds(void) {
  struct timespec now;
  if (clock_gettime(CLOCK_MONOTONIC, &now) != 0) _exit(125);
  return (int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000;
}
static void push(unsigned short code, unsigned char jt, unsigned char jf, unsigned int k) {
  if (filter_count >= sizeof(filters) / sizeof(filters[0])) _exit(125);
  filters[filter_count++] = (struct sock_filter){code, jt, jf, k};
}
#define LOAD_NR() push(BPF_LD|BPF_W|BPF_ABS,0,0,offsetof(struct seccomp_data,nr))
#define LOAD_ARG(n) push(BPF_LD|BPF_W|BPF_ABS,0,0,offsetof(struct seccomp_data,args)+(n)*8)
#define ALLOW() push(BPF_RET|BPF_K,0,0,SECCOMP_RET_ALLOW)
#define DENY() push(BPF_RET|BPF_K,0,0,SECCOMP_RET_ERRNO|EPERM)

static void deny_syscall(unsigned int number) {
  push(BPF_JMP|BPF_JEQ|BPF_K,0,1,number); DENY();
}
static void own_process_syscall(unsigned int number, unsigned int pid, int zero, int group) {
  /* Each matching branch returns; nonmatching syscalls retain their number. */
  unsigned int body = 4 + (zero ? 2 : 0) + (group ? 2 : 0);
  push(BPF_JMP|BPF_JEQ|BPF_K,0,(unsigned char)body,number);
  LOAD_ARG(0);
  push(BPF_JMP|BPF_JEQ|BPF_K,0,1,pid); ALLOW();
  if (zero) { push(BPF_JMP|BPF_JEQ|BPF_K,0,1,0); ALLOW(); }
  if (group) { push(BPF_JMP|BPF_JEQ|BPF_K,0,1,(unsigned int)-(int)pid); ALLOW(); }
  DENY();
}

static int isolate_child(void) {
  const unsigned int pid = (unsigned int)getpid();
  if (setsid() < 0 || prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0) != 0) return -1;
  filter_count = 0;
  push(BPF_LD|BPF_W|BPF_ABS,0,0,offsetof(struct seccomp_data,arch));
#if defined(__x86_64__)
  push(BPF_JMP|BPF_JEQ|BPF_K,1,0,AUDIT_ARCH_X86_64);
#elif defined(__aarch64__)
  push(BPF_JMP|BPF_JEQ|BPF_K,1,0,AUDIT_ARCH_AARCH64);
#else
#error Unsupported process guardian architecture
#endif
  push(BPF_RET|BPF_K,0,0,SECCOMP_RET_KILL_PROCESS);
  LOAD_NR();
#if defined(__x86_64__)
  /* An x32 syscall uses the same audit arch with a different syscall table. */
  push(BPF_JMP|BPF_JGE|BPF_K,0,1,0x40000000U); DENY();
#endif
  own_process_syscall(__NR_kill,pid,1,1);
  own_process_syscall(__NR_tkill,pid,0,0);
  own_process_syscall(__NR_tgkill,pid,0,0);
  own_process_syscall(__NR_rt_sigqueueinfo,pid,0,0);
  own_process_syscall(__NR_rt_tgsigqueueinfo,pid,0,0);
  deny_syscall(__NR_ptrace);
  deny_syscall(__NR_process_vm_readv);
  deny_syscall(__NR_process_vm_writev);
#ifdef __NR_pidfd_send_signal
  deny_syscall(__NR_pidfd_send_signal);
#endif
#ifdef __NR_pidfd_getfd
  deny_syscall(__NR_pidfd_getfd);
#endif
#ifdef __NR_process_madvise
  deny_syscall(__NR_process_madvise);
#endif
#ifdef __NR_process_mrelease
  deny_syscall(__NR_process_mrelease);
#endif
  deny_syscall(__NR_unshare);
  deny_syscall(__NR_setns);
  /* clone3's flags live behind a pointer. ENOSYS permits libc's clone fallback. */
#ifdef __NR_clone3
  push(BPF_JMP|BPF_JEQ|BPF_K,0,1,__NR_clone3);
  push(BPF_RET|BPF_K,0,0,SECCOMP_RET_ERRNO|ENOSYS);
#endif
  push(BPF_JMP|BPF_JEQ|BPF_K,0,4,__NR_clone);
  LOAD_ARG(0);
  push(BPF_ALU|BPF_AND|BPF_K,0,0,CLONE_PARENT|CLONE_NEWPID|CLONE_NEWUSER|CLONE_NEWNS|CLONE_NEWNET|CLONE_NEWIPC|CLONE_NEWUTS|CLONE_NEWCGROUP);
  push(BPF_JMP|BPF_JEQ|BPF_K,1,0,0); DENY();
  LOAD_NR();
  /* Async I/O ownership is another route for signalling unrelated processes. */
  push(BPF_JMP|BPF_JEQ|BPF_K,0,7,__NR_fcntl);
  LOAD_ARG(1);
  push(BPF_JMP|BPF_JEQ|BPF_K,0,1,F_SETOWN); DENY();
  push(BPF_JMP|BPF_JEQ|BPF_K,0,1,F_SETOWN_EX); DENY();
  push(BPF_JMP|BPF_JEQ|BPF_K,0,1,F_SETSIG); DENY();
  LOAD_NR();
  push(BPF_JMP|BPF_JEQ|BPF_K,0,9,__NR_ioctl);
  LOAD_ARG(1);
  push(BPF_JMP|BPF_JEQ|BPF_K,0,1,0x5412U); DENY(); /* TIOCSTI */
  push(BPF_JMP|BPF_JEQ|BPF_K,0,1,0x40045436U); DENY(); /* TIOCSIG */
  push(BPF_JMP|BPF_JEQ|BPF_K,0,1,0x8901U); DENY(); /* FIOSETOWN */
  push(BPF_JMP|BPF_JEQ|BPF_K,0,1,0x8902U); DENY(); /* SIOCSPGRP */
  LOAD_NR();
  own_process_syscall(__NR_prlimit64,pid,1,0);
  own_process_syscall(__NR_sched_setaffinity,pid,1,0);
  own_process_syscall(__NR_sched_setscheduler,pid,1,0);
  own_process_syscall(__NR_sched_setparam,pid,1,0);
#ifdef __NR_sched_setattr
  own_process_syscall(__NR_sched_setattr,pid,1,0);
#endif
  /* Priority changes targeting a user/group could affect the executor too. */
  push(BPF_JMP|BPF_JEQ|BPF_K,0,7,__NR_setpriority);
  LOAD_ARG(0); push(BPF_JMP|BPF_JEQ|BPF_K,1,0,PRIO_PROCESS); DENY();
  LOAD_ARG(1); push(BPF_JMP|BPF_JEQ|BPF_K,2,0,0);
  push(BPF_JMP|BPF_JEQ|BPF_K,1,0,pid); DENY();
  ALLOW();
  struct sock_fprog program = {.len=filter_count,.filter=filters};
  return prctl(PR_SET_SECCOMP,SECCOMP_MODE_FILTER,&program);
}

/* Read only the guardian's direct children. Reaping/killing a parent adopts its
 * descendants here even if they changed session/process-group or double-forked.
 */
static int kill_children(void) {
  /* CONFIG_PROC_CHILDREN is optional. PPID in proc stat is always available
   * on supported procfs hosts; no child can reuse a PID before we reap it. */
  DIR *directory=opendir("/proc");
  if (!directory) return -1;
  struct dirent *entry; int count=0,scanned=0;
  while ((entry=readdir(directory))!=NULL) {
    char *end=NULL; long child=strtol(entry->d_name,&end,10);
    if (!end || *end || child<=1 || child>2147483647L) continue;
    if (++scanned>65536) { closedir(directory); return -1; }
    char filename[96],record[4096];
    snprintf(filename,sizeof(filename),"/proc/%ld/stat",child);
    FILE *file=fopen(filename,"r");
    if (!file) continue; /* Unrelated/inaccessible or concurrently exited PID. */
    char *line=fgets(record,sizeof(record),file); fclose(file);
    if (!line) continue;
    char *comm=strrchr(record,')'),state; long parent;
    if (!comm || sscanf(comm+1," %c %ld",&state,&parent)!=2 || parent!=(long)getpid()) continue;
    if (++count>MAX_DIRECT_CHILDREN) { closedir(directory); return -1; }
    if (kill((pid_t)child,SIGKILL)!=0 && errno!=ESRCH) { closedir(directory); return -1; }
  }
  closedir(directory); return 0;
}
static void failed(const char *reason) {
  dprintf(STATUS_FD,"{\"contract\":\"%s\",\"state\":\"failed\",\"reason\":\"%s\"}\n",GUARDIAN_CONTRACT,reason);
}

int main(int argc, char **argv) {
  int probe=argc==2 && strcmp(argv[1],"--probe")==0;
  long max_runtime=60000;
  if (!probe) {
    if (argc<5 || strcmp(argv[1],"--max-runtime-ms") || strcmp(argv[3],"--")) return 125;
    char *end=NULL; max_runtime=strtol(argv[2],&end,10);
    if (!end || *end || max_runtime<1 || max_runtime>900000) return 125;
  }
  pid_t owner=getppid();
  if (prctl(PR_SET_CHILD_SUBREAPER,1,0,0,0)!=0 || prctl(PR_SET_DUMPABLE,0,0,0,0)!=0 || prctl(PR_SET_PDEATHSIG,SIGTERM,0,0,0)!=0) return 125;
  struct sigaction action={0}; action.sa_handler=stop_handler; sigemptyset(&action.sa_mask);
  if (sigaction(SIGTERM,&action,NULL)!=0 || sigaction(SIGINT,&action,NULL)!=0 || sigaction(SIGHUP,&action,NULL)!=0) return 125;
  if (getppid()!=owner) return 125;
  if (!probe) dprintf(STATUS_FD,"{\"contract\":\"%s\",\"state\":\"ready\"}\n",GUARDIAN_CONTRACT);
  const pid_t guardian=getpid();
  pid_t main_child=-1;
  if (!stopping) main_child=fork();
  if (main_child<0 && !stopping) { failed("fork-unavailable"); return 125; }
  if (main_child==0) {
    close(STATUS_FD);
    if (prctl(PR_SET_PDEATHSIG,SIGKILL,0,0,0)!=0 || getppid()!=guardian || isolate_child()!=0) _exit(126);
    if (probe) {
      errno=0;
      if (kill(getppid(),0)!=-1 || errno!=EPERM || kill(getpid(),0)!=0) _exit(126);
      _exit(0);
    }
    execvp(argv[4],&argv[4]);
    perror("The kernel command could not be started"); _exit(127);
  }
  int status=0,main_done=main_child<0,reaped=0,expired=0;
  int64_t start=milliseconds(),cleanup=-1;
  for (;;) {
    for (;;) {
      int child_status=0;
      pid_t child=waitpid(-1,&child_status,WNOHANG);
      if (child>0) { reaped++; if(child==main_child) { status=child_status; main_done=1; } continue; }
      if (child<0 && errno==ECHILD) {
        if (!main_done) { failed("primary-status-missing"); return 125; }
        int exit_code=WIFEXITED(status) ? WEXITSTATUS(status) : 128+(WIFSIGNALED(status)?WTERMSIG(status):0);
        if (probe) {
          if (exit_code!=0) return 125;
          puts("{\"contract\":\"pilot.process-guardian.v1\",\"subreaper\":true,\"childSeccomp\":true,\"protectedGuardian\":true}"); return 0;
        }
        dprintf(STATUS_FD,"{\"contract\":\"%s\",\"state\":\"complete\",\"allChildrenReaped\":true,\"childrenReaped\":%d,\"mainExitCode\":%d,\"timedOut\":%s}\n",GUARDIAN_CONTRACT,reaped,exit_code,expired?"true":"false");
        return expired ? 124 : exit_code;
      }
      if (child<0 && errno!=EINTR) { failed("wait-unavailable"); return 125; }
      break;
    }
    int64_t now=milliseconds();
    if (now-start>=max_runtime) { stopping=1; expired=1; }
    if (stopping || main_done) {
      if (cleanup<0) cleanup=now;
      if (kill_children()!=0) { failed("descendant-custody-unavailable"); return 125; }
      if (now-cleanup>=CLEANUP_LIMIT_MS) { failed("descendant-reap-timeout"); return 125; }
    }
    struct timespec pause={.tv_sec=0,.tv_nsec=5000000}; nanosleep(&pause,NULL);
  }
}
