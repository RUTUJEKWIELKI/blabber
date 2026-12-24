import { DeskLead } from "@/components/community-desk/desk";
import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, FolderKanban, MessageCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { optionalStringParam } from "@/lib/search-params";

import {
  EmptyBox,
  ErrorLine,
  LoadingLine,
  inputCls,
  labelCls,
  panelCls,
  useInvalidate,
} from "@/components/extras/shared";
import { CreateDisclosure } from "@/components/create-disclosure";
import SocialAppShell from "@/components/social-app-shell";
import { PersonLine, UniqueNotifications } from "@/components/unique/shared";
import { translate, useI18n, type MessageKey } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { uploadErrorKey, uploadImage, IMAGE_ACCEPT } from "@/lib/upload";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/projects")({
  component: ProjectsPage,
  validateSearch: z.object({ project: optionalStringParam(200) }),
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.projects") }] }),
});

const STATUS_KEYS: Record<string, MessageKey> = {
  open: "unique.projectStatusOpen",
  active: "unique.projectStatusActive",
  done: "unique.projectStatusDone",
  archived: "unique.projectStatusArchived",
};
const ROLE_KEYS: Record<string, MessageKey> = {
  owner: "unique.projectRoleOwner",
  admin: "unique.projectRoleAdmin",
  member: "unique.projectRoleMember",
};
const COLUMNS = [
  { id: "todo", label: "unique.projectColumnTodo" },
  { id: "doing", label: "unique.projectColumnDoing" },
  { id: "done", label: "unique.projectColumnDone" },
] as const;

const parseSkills = (value: string) =>
  value.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 12);

function useOnError() {
  const { t, tError } = useI18n();
  return (error: unknown) => {
    const key = uploadErrorKey(error);
    toast.error(key ? t(key) : tError(error as never));
  };
}

function ProjectList() {
  const { t } = useI18n();
  const navigate = Route.useNavigate();
  const onError = useOnError();
  const invalidate = useInvalidate();
  const [query, setQuery] = useState("");
  const [skill, setSkill] = useState("");
  const [lookingOnly, setLookingOnly] = useState(false);
  const [mineOnly, setMineOnly] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [skills, setSkills] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [lookingFor, setLookingFor] = useState(true);

  const projects = useQuery(
    trpc.unique.listProjects.queryOptions({
      query: query.trim() || undefined,
      skill: skill.trim() || undefined,
      lookingOnly,
      mineOnly,
    }),
  );
  const create = useMutation(
    trpc.unique.createProject.mutationOptions({
      onSuccess: async (result) => {
        toast.success(t("unique.projectCreated"));
        await invalidate();
        await navigate({ search: { project: result.id } });
      },
      onError,
    }),
  );

  return (
    <>
      <div className="mt-6 flex flex-wrap gap-3">
        <label className={`${labelCls} min-w-0 flex-[1_1_13rem]`}>
          {t("unique.projectSearchPlaceholder")}
          <input
            value={query}
            maxLength={80}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("unique.projectSearchPlaceholder")}
            className={inputCls}
          />
        </label>
        <label className={`${labelCls} min-w-0 flex-[1_1_11rem]`}>
          {t("unique.projectSkillPlaceholder")}
          <input
            value={skill}
            maxLength={40}
            onChange={(e) => setSkill(e.target.value)}
            placeholder={t("unique.projectSkillPlaceholder")}
            className={inputCls}
          />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant={lookingOnly ? "default" : "outline"}
          className="min-h-11 rounded-full font-semibold"
          aria-pressed={lookingOnly}
          onClick={() => setLookingOnly((v) => !v)}
        >
          {t("unique.projectLookingOnly")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mineOnly ? "default" : "outline"}
          className="min-h-11 rounded-full font-semibold"
          aria-pressed={mineOnly}
          onClick={() => setMineOnly((v) => !v)}
        >
          {t("unique.projectMineOnly")}
        </Button>
      </div>

      {projects.isPending ? (
        <LoadingLine />
      ) : projects.isError ? (
        <div className="mt-4">
          <ErrorLine />
        </div>
      ) : !projects.data?.length ? (
        <div className="mt-4">
          <EmptyBox>{t("unique.projectEmpty")}</EmptyBox>
        </div>
      ) : (
        <ul className="mt-4 grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,19rem),1fr))]">
          {projects.data.map((project) => (
            <li key={project.id} className={panelCls}>
              <button
                type="button"
                onClick={() => void navigate({ search: { project: project.id } })}
                className="block w-full min-h-11 cursor-pointer text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <FolderKanban className="size-5 text-primary-text" aria-hidden="true" />
                  <span className="text-[17px] leading-6 font-semibold">{project.title}</span>
                  <span className="text-xs font-medium text-muted-foreground">
                    {t(STATUS_KEYS[project.status] ?? "unique.projectStatusOpen")}
                    {project.lookingFor && <> · {t("unique.projectLooking")}</>}
                  </span>
                </span>
                {project.description && (
                  <span className="mt-1 block text-sm leading-6 text-muted-foreground">
                    {project.description}
                  </span>
                )}
                {project.skills.length > 0 && (
                  <span className="mt-2 flex flex-wrap gap-1.5">
                    {project.skills.map((s) => (
                      <span
                        key={s}
                        className="rounded-xl border border-border bg-muted px-2 py-0.5 text-xs font-medium"
                      >
                        {s}
                      </span>
                    ))}
                  </span>
                )}
                <span className="mt-2 block text-xs text-muted-foreground">
                  {t("unique.projectMembers", { count: project.memberCount })} ·{" "}
                  {t("unique.projectTasksCount", { count: project.taskCount })}
                  {project.owner && <> · {project.owner.name}</>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <CreateDisclosure label={t("unique.projectCreate")} className="mt-8" panelClassName="mt-4">
      <form
        className={`${panelCls} space-y-3`}
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({
            title: title.trim(),
            description: description.trim() || undefined,
            skills: parseSkills(skills),
            isPublic,
            lookingFor,
          });
        }}
      >
        <label className={labelCls}>
          {t("unique.projectTitleLabel")}
          <input value={title} maxLength={120} required onChange={(e) => setTitle(e.target.value)} className={inputCls} />
        </label>
        <label className={labelCls}>
          {t("unique.projectDescLabel")}
          <textarea value={description} maxLength={2000} rows={3} onChange={(e) => setDescription(e.target.value)} className={`${inputCls} py-2`} />
        </label>
        <label className={labelCls}>
          {t("unique.projectSkillsLabel")}
          <input
            value={skills}
            onChange={(e) => setSkills(e.target.value)}
            placeholder={t("unique.projectSkillsHint")}
            className={inputCls}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant={isPublic ? "default" : "outline"} className="min-h-11 rounded-full font-semibold" aria-pressed={isPublic} onClick={() => setIsPublic((v) => !v)}>
            {t("unique.projectPublic")}
          </Button>
          <Button type="button" size="sm" variant={lookingFor ? "default" : "outline"} className="min-h-11 rounded-full font-semibold" aria-pressed={lookingFor} onClick={() => setLookingFor((v) => !v)}>
            {t("unique.projectLooking")}
          </Button>
        </div>
        <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={create.isPending || title.trim().length < 3}>
          {t("unique.projectCreateBtn")}
        </Button>
      </form>
      </CreateDisclosure>
    </>
  );
}

function ProjectDetail({ projectId }: { projectId: string }) {
  const { t, language } = useI18n();
  const navigate = useNavigate();
  const routeNavigate = Route.useNavigate();
  const onError = useOnError();
  const invalidate = useInvalidate();
  const detail = useQuery(trpc.unique.projectDetail.queryOptions({ projectId }));

  const [applyMessage, setApplyMessage] = useState("");
  const [applySkills, setApplySkills] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskColumn, setTaskColumn] = useState<(typeof COLUMNS)[number]["id"]>("todo");
  const [taskAssignee, setTaskAssignee] = useState("");
  const [updateTitle, setUpdateTitle] = useState("");
  const [updateBody, setUpdateBody] = useState("");
  const [updatePublic, setUpdatePublic] = useState(true);
  const [fileName, setFileName] = useState("");
  const [fileUrl, setFileUrl] = useState("");
  const [uploading, setUploading] = useState(false);

  const done = async () => {
    await invalidate();
  };
  const apply = useMutation(
    trpc.unique.applyToProject.mutationOptions({
      onSuccess: async () => {
        toast.success(t("unique.projectApplied"));
        await done();
      },
      onError,
    }),
  );
  const review = useMutation(
    trpc.unique.reviewApplication.mutationOptions({ onSuccess: done, onError }),
  );
  const setRole = useMutation(
    trpc.unique.setMemberRole.mutationOptions({ onSuccess: done, onError }),
  );
  const removeMember = useMutation(
    trpc.unique.removeMember.mutationOptions({ onSuccess: done, onError }),
  );
  const leave = useMutation(
    trpc.unique.leaveProject.mutationOptions({
      onSuccess: async () => {
        await done();
        await routeNavigate({ search: {} });
      },
      onError,
    }),
  );
  const deleteProject = useMutation(
    trpc.unique.deleteProject.mutationOptions({
      onSuccess: async () => {
        await done();
        await routeNavigate({ search: {} });
      },
      onError,
    }),
  );
  const updateProject = useMutation(
    trpc.unique.updateProject.mutationOptions({
      onSuccess: async () => {
        toast.success(t("unique.projectSaved"));
        await done();
      },
      onError,
    }),
  );
  const createTask = useMutation(
    trpc.unique.createTask.mutationOptions({
      onSuccess: async () => {
        setTaskTitle("");
        await done();
      },
      onError,
    }),
  );
  const updateTask = useMutation(
    trpc.unique.updateTask.mutationOptions({ onSuccess: done, onError }),
  );
  const deleteTask = useMutation(
    trpc.unique.deleteTask.mutationOptions({ onSuccess: done, onError }),
  );
  const postUpdate = useMutation(
    trpc.unique.postProjectUpdate.mutationOptions({
      onSuccess: async () => {
        setUpdateTitle("");
        setUpdateBody("");
        await done();
      },
      onError,
    }),
  );
  const addFile = useMutation(
    trpc.unique.addProjectFile.mutationOptions({
      onSuccess: async () => {
        setFileName("");
        setFileUrl("");
        await done();
      },
      onError,
    }),
  );
  const removeFile = useMutation(
    trpc.unique.removeProjectFile.mutationOptions({ onSuccess: done, onError }),
  );
  const ensureChat = useMutation(
    trpc.unique.ensureProjectChat.mutationOptions({
      onSuccess: async (result) => {
        await navigate({
          to: "/messages/$conversationId",
          params: { conversationId: result.conversationId },
        });
      },
      onError,
    }),
  );

  if (detail.isPending) return <LoadingLine />;
  if (detail.isError || !detail.data) {
    return (
      <div className="mt-6">
        <ErrorLine />
      </div>
    );
  }
  const project = detail.data;
  const isOwner = project.myRole === "owner";

  async function onFileImage(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadImage(file, "post");
      addFile.mutate({ projectId, name: file.name, url, kind: "image" });
    } catch (error) {
      onError(error);
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="mt-6">
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="min-h-11 rounded-full font-semibold"
        onClick={() => void routeNavigate({ search: {} })}
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> {t("unique.projectBack")}
      </Button>

      <div className={`${panelCls} mt-4`}>
        <h2 className="flex flex-wrap items-center gap-2 text-[21px] leading-7 font-[650] tracking-[-0.01em]">
          <FolderKanban className="size-6 text-primary-text" aria-hidden="true" />
          {project.title}
        </h2>
        <p className="mt-1 text-xs font-medium text-muted-foreground">
          {t(STATUS_KEYS[project.status] ?? "unique.projectStatusOpen")}
          {project.lookingFor && <> · {t("unique.projectLooking")}</>}
          {project.myRole && <> · {t(ROLE_KEYS[project.myRole] ?? "unique.projectRoleMember")}</>}
        </p>
        {project.description && (
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{project.description}</p>
        )}
        {project.skills.length > 0 && (
          <p className="mt-3 flex flex-wrap gap-1.5">
            {project.skills.map((s) => (
              <span key={s} className="rounded-xl border border-border bg-muted px-2 py-0.5 text-xs font-medium">
                {s}
              </span>
            ))}
          </p>
        )}
        <div className="mt-3">
          <PersonLine user={project.owner} />
        </div>

        {project.isMember && (
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              type="button"
              className="min-h-11 rounded-full font-semibold"
              disabled={ensureChat.isPending}
              onClick={() => ensureChat.mutate({ projectId })}
            >
              <MessageCircle className="size-4" aria-hidden="true" /> {t("unique.projectChatOpen")}
            </Button>
            {!isOwner && (
              <Button
                type="button"
                variant="outline"
                className="min-h-11 rounded-full font-semibold"
                disabled={leave.isPending}
                onClick={() => leave.mutate({ projectId })}
              >
                {t("unique.projectLeave")}
              </Button>
            )}
            {isOwner && (
              <Button
                type="button"
                variant="ghost"
                className="min-h-11 text-destructive rounded-full font-semibold"
                disabled={deleteProject.isPending}
                onClick={() => deleteProject.mutate({ projectId })}
              >
                {t("unique.projectDelete")}
              </Button>
            )}
          </div>
        )}

        {project.canManage && (
          <div className="mt-4 border-t border-border pt-4">
            <h3 className="text-sm font-semibold">{t("unique.projectEdit")}</h3>
            <div className="mt-2 flex flex-wrap gap-2">
              {(Object.keys(STATUS_KEYS) as Array<keyof typeof STATUS_KEYS>).map((status) => (
                <Button
                  key={status}
                  type="button"
                  size="sm"
                  variant={project.status === status ? "default" : "outline"}
                  className="min-h-11 rounded-full font-semibold"
                  aria-pressed={project.status === status}
                  onClick={() =>
                    updateProject.mutate({
                      projectId,
                      status: status as "open" | "active" | "done" | "archived",
                    })
                  }
                >
                  {t(STATUS_KEYS[status]!)}
                </Button>
              ))}
              <Button
                type="button"
                size="sm"
                variant={project.lookingFor ? "default" : "outline"}
                className="min-h-11 rounded-full font-semibold"
                aria-pressed={project.lookingFor}
                onClick={() => updateProject.mutate({ projectId, lookingFor: !project.lookingFor })}
              >
                {t("unique.projectLooking")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={project.isPublic ? "default" : "outline"}
                className="min-h-11 rounded-full font-semibold"
                aria-pressed={project.isPublic}
                onClick={() => updateProject.mutate({ projectId, isPublic: !project.isPublic })}
              >
                {t("unique.projectPublic")}
              </Button>
            </div>
          </div>
        )}

        {!project.isMember && (
          <div className="mt-4 border-t border-border pt-4">
            {project.myApplication?.status === "pending" ? (
              <p className="text-sm font-medium">{t("unique.projectApplicationPending")}</p>
            ) : project.myApplication?.status === "rejected" ? (
              <p className="text-sm text-muted-foreground">{t("unique.projectApplicationRejected")}</p>
            ) : null}
            {project.lookingFor && project.myApplication?.status !== "pending" && (
              <form
                className="mt-3 space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  apply.mutate({
                    projectId,
                    message: applyMessage.trim(),
                    skills: parseSkills(applySkills),
                  });
                }}
              >
                <h3 className="text-base font-semibold">{t("unique.projectApply")}</h3>
                <label className={labelCls}>
                  {t("unique.projectApplyMessage")}
                  <textarea value={applyMessage} maxLength={1000} rows={3} required onChange={(e) => setApplyMessage(e.target.value)} className={`${inputCls} py-2`} />
                </label>
                <label className={labelCls}>
                  {t("unique.projectApplySkills")}
                  <input value={applySkills} onChange={(e) => setApplySkills(e.target.value)} placeholder={t("unique.projectSkillsHint")} className={inputCls} />
                </label>
                <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={apply.isPending || applyMessage.trim().length < 3}>
                  {t("unique.projectApplySend")}
                </Button>
              </form>
            )}
            <p className="mt-3 text-sm text-muted-foreground">{t("unique.projectNotMember")}</p>
          </div>
        )}
      </div>

      <nav className="cd-jump" aria-label={t("unique.projectsTitle")}>
        <a href="#project-members">{t("unique.projectMembersTitle")}</a>
        {project.isMember && <><a href="#project-board">{t("unique.projectBoard")}</a><a href="#project-files">{t("unique.projectFiles")}</a></>}
        <a href="#project-updates">{t("unique.projectUpdates")}</a>
        {project.canManage && project.applications.length > 0 && <a href="#project-applications">{t("unique.projectApplications")}</a>}
      </nav>
      {project.canManage && project.applications.length > 0 && (
        <>
          <h3 tabIndex={-1} id="project-applications" className="mt-8 text-[17px] leading-6 font-semibold">{t("unique.projectApplications")}</h3>
          <ul className="mt-3 space-y-3">
            {project.applications.map((application) => (
              <li key={application.id} className={panelCls}>
                <PersonLine user={application.applicant} />
                <p className="mt-1 text-sm leading-6">{application.message}</p>
                {application.skills.length > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">{application.skills.join(", ")}</p>
                )}
                {application.status === "pending" ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button type="button" size="sm" className="min-h-11 rounded-full font-semibold" disabled={review.isPending} onClick={() => review.mutate({ applicationId: application.id, decision: "accepted" })}>
                      {t("unique.projectAccept")}
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={review.isPending} onClick={() => review.mutate({ applicationId: application.id, decision: "rejected" })}>
                      {t("unique.projectReject")}
                    </Button>
                  </div>
                ) : (
                  <p className="mt-2 text-xs font-medium text-muted-foreground">
                    {application.status === "accepted"
                      ? t("unique.projectApplicationAccepted")
                      : t("unique.projectApplicationRejected")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      <h3 tabIndex={-1} id="project-members" className="mt-8 text-[17px] leading-6 font-semibold">{t("unique.projectMembersTitle")}</h3>
      <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
        {project.members.map((member) => (
          <li key={member.user?.id ?? member.role} className="flex flex-wrap items-center gap-3 px-4 py-2">
            <span className="min-w-0 flex-1">
              <PersonLine user={member.user} />
            </span>
            <span className="text-xs font-medium text-muted-foreground">
              {t(ROLE_KEYS[member.role] ?? "unique.projectRoleMember")}
            </span>
            {isOwner && member.role !== "owner" && member.user && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-11 rounded-full font-semibold"
                  disabled={setRole.isPending}
                  onClick={() =>
                    setRole.mutate({
                      projectId,
                      userId: member.user!.id,
                      role: member.role === "admin" ? "member" : "admin",
                    })
                  }
                >
                  {member.role === "admin" ? t("unique.projectMakeMember") : t("unique.projectMakeAdmin")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="min-h-11 text-destructive rounded-full font-semibold"
                  disabled={removeMember.isPending}
                  onClick={() => removeMember.mutate({ projectId, userId: member.user!.id })}
                >
                  {t("unique.projectRemoveMember")}
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>

      {project.isMember && (
        <>
          <h3 tabIndex={-1} id="project-board" className="mt-8 text-[17px] leading-6 font-semibold">{t("unique.projectBoard")}</h3>
          <div className="mt-3 grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr))]">
            {COLUMNS.map((column) => (
              <div key={column.id} className="cd-lane" data-column={column.id}>
                <h4>{t(column.label)} <span>{project.tasks.filter((task) => task.column === column.id).length.toLocaleString(language)}</span></h4>
                <ul className="mt-2 space-y-2">
                  {project.tasks
                    .filter((task) => task.column === column.id)
                    .map((task) => (
                      <li key={task.id} className="rounded-xl border border-border bg-background p-3">
                        <p dir="auto" className="text-sm font-medium [overflow-wrap:anywhere]">{task.title}</p>
                        {task.description && (
                          <p dir="auto" className="mt-0.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">{task.description}</p>
                        )}
                        <p className="mt-1 text-xs text-muted-foreground">
                          {task.assignee ? task.assignee.name : t("unique.projectTaskUnassigned")}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1">
                          {COLUMNS.filter((c) => c.id !== column.id).map((target) => (
                            <Button
                              key={target.id}
                              type="button"
                              size="sm"
                              variant="outline"
                              className="min-h-11 rounded-full font-semibold"
                              disabled={updateTask.isPending}
                              onClick={() => updateTask.mutate({ taskId: task.id, column: target.id })}
                            >
                              {t(target.label)}
                            </Button>
                          ))}
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="min-h-11 text-destructive rounded-full font-semibold"
                            disabled={deleteTask.isPending}
                            onClick={() => deleteTask.mutate({ taskId: task.id })}
                          >
                            {t("common.delete")}
                          </Button>
                        </div>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </div>
          <form
            className={`${panelCls} mt-3 flex flex-wrap items-end gap-3`}
            onSubmit={(e) => {
              e.preventDefault();
              createTask.mutate({
                projectId,
                title: taskTitle.trim(),
                column: taskColumn,
                assigneeId: taskAssignee || null,
              });
            }}
          >
            <label className={`${labelCls} min-w-0 flex-[1_1_13rem]`}>
              {t("unique.projectTaskTitle")}
              <input value={taskTitle} maxLength={160} required onChange={(e) => setTaskTitle(e.target.value)} className={inputCls} />
            </label>
            <label className={labelCls}>
              {t("unique.projectBoard")}
              <Select value={taskColumn} onChange={(e) => setTaskColumn(e.target.value as typeof taskColumn)} className={inputCls}>
                {COLUMNS.map((column) => (
                  <option key={column.id} value={column.id}>
                    {t(column.label)}
                  </option>
                ))}
              </Select>
            </label>
            <label className={labelCls}>
              {t("unique.projectTaskAssign")}
              <Select value={taskAssignee} onChange={(e) => setTaskAssignee(e.target.value)} className={inputCls}>
                <option value="">{t("unique.projectTaskUnassigned")}</option>
                {project.members
                  .filter((m) => m.user)
                  .map((m) => (
                    <option key={m.user!.id} value={m.user!.id}>
                      {m.user!.name}
                    </option>
                  ))}
              </Select>
            </label>
            <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={createTask.isPending || !taskTitle.trim()}>
              {t("unique.projectTaskAdd")}
            </Button>
          </form>

          <h3 tabIndex={-1} id="project-files" className="mt-8 text-[17px] leading-6 font-semibold">{t("unique.projectFiles")}</h3>
          {!project.files.length ? (
            <div className="mt-3">
              <EmptyBox>{t("unique.projectFilesEmpty")}</EmptyBox>
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
              {project.files.map((file) => (
                <li key={file.id} className="flex flex-wrap items-center gap-3 px-4 py-2">
                  {file.kind === "image" && (
                    <img src={file.url} alt="" className="size-11 rounded-full border border-border object-cover" loading="lazy" />
                  )}
                  <a
                    href={file.url}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-11 min-w-0 flex-1 content-center truncate text-sm font-medium text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {file.name}
                  </a>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="min-h-11 text-destructive rounded-full font-semibold"
                    disabled={removeFile.isPending}
                    onClick={() => removeFile.mutate({ fileId: file.id })}
                  >
                    {t("common.delete")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <form
            className={`${panelCls} mt-3 flex flex-wrap items-end gap-3`}
            onSubmit={(e) => {
              e.preventDefault();
              addFile.mutate({ projectId, name: fileName.trim(), url: fileUrl.trim(), kind: "link" });
            }}
          >
            <label className={`${labelCls} min-w-0 flex-[1_1_11rem]`}>
              {t("unique.projectFileName")}
              <input value={fileName} maxLength={160} required onChange={(e) => setFileName(e.target.value)} className={inputCls} />
            </label>
            <label className={`${labelCls} min-w-0 flex-[1_1_13rem]`}>
              {t("unique.projectFileUrl")}
              <input value={fileUrl} type="url" required onChange={(e) => setFileUrl(e.target.value)} placeholder="https://…" className={inputCls} />
            </label>
            <Button type="submit" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={addFile.isPending || !fileName.trim() || !fileUrl.trim()}>
              {t("unique.projectFileAdd")}
            </Button>
            <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border bg-card px-3 text-sm font-medium hover:bg-muted focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
              {t("unique.projectFileUpload")}
              <input
                type="file"
                accept={IMAGE_ACCEPT}
                className="sr-only"
                disabled={uploading}
                onChange={(e) => void onFileImage(e.target.files?.[0])}
              />
            </label>
          </form>
        </>
      )}

      <h3 tabIndex={-1} id="project-updates" className="mt-8 text-[17px] leading-6 font-semibold">{t("unique.projectUpdates")}</h3>
      {!project.updates.length ? (
        <div className="mt-3">
          <EmptyBox>{t("unique.projectUpdatesEmpty")}</EmptyBox>
        </div>
      ) : (
        <ul className="mt-3 space-y-3">
          {project.updates.map((update) => (
            <li key={update.id} className={panelCls}>
              {update.title && <h4 className="text-base font-semibold">{update.title}</h4>}
              <p className="mt-1 whitespace-pre-wrap text-sm leading-6">{update.body}</p>
              {update.mediaUrl && (
                <img src={update.mediaUrl} alt="" className="mt-3 aspect-[16/10] max-h-80 w-full rounded-xl border border-border object-cover" loading="lazy" />
              )}
              {update.linkUrl && (
                <p className="mt-2 text-sm">
                  <a href={update.linkUrl} target="_blank" rel="noreferrer" className="font-medium text-primary-text underline-offset-4 hover:underline">
                    {update.linkUrl}
                  </a>
                </p>
              )}
              <div className="mt-2">
                <PersonLine user={update.author} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {project.isMember && (
        <form
          className={`${panelCls} mt-3 space-y-3`}
          onSubmit={(e) => {
            e.preventDefault();
            postUpdate.mutate({
              projectId,
              title: updateTitle.trim() || undefined,
              body: updateBody.trim(),
              isPublic: updatePublic,
            });
          }}
        >
          <h4 className="text-base font-semibold">{t("unique.projectUpdateAdd")}</h4>
          <label className={labelCls}>
            {t("unique.projectUpdateTitle")}
            <input value={updateTitle} maxLength={160} onChange={(e) => setUpdateTitle(e.target.value)} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("unique.projectUpdateBody")}
            <textarea value={updateBody} maxLength={4000} rows={3} required onChange={(e) => setUpdateBody(e.target.value)} className={`${inputCls} py-2`} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant={updatePublic ? "default" : "outline"} className="min-h-11 rounded-full font-semibold" aria-pressed={updatePublic} onClick={() => setUpdatePublic((v) => !v)}>
              {t("unique.projectUpdatePublic")}
            </Button>
            <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={postUpdate.isPending || !updateBody.trim()}>
              {t("unique.projectUpdateSend")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function ProjectsPage() {
  const { t } = useI18n();
  const { project } = Route.useSearch();
  return (
    <SocialAppShell activePage="explore">
      <section className="cd-page">
        <DeskLead area="projects" title={t("unique.projectsTitle")} description={t("unique.projectsSubtitle")} />
        <UniqueNotifications />
        {project ? <ProjectDetail projectId={project} /> : <ProjectList />}
      </section>
    </SocialAppShell>
  );
}
