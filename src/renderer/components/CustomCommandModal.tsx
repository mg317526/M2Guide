import { Button, Form, Input, Modal, Select, Space } from "antd";
import type { CustomCommandInput, CommandRecord } from "../../shared/types";
import { useEffect } from "react";

interface CustomCommandModalProps {
  loading: boolean;
  open: boolean;
  command: CommandRecord | null;
  onCancel: () => void;
  onSubmit: (payload: CustomCommandInput) => Promise<void>;
}

interface FormValues {
  name: string;
  type: string;
  syntax: string;
  description: string;
  parameters: Array<{ name: string; type: string; description: string }>;
  returnValue: string;
  exampleCode: string;
  notes: string;
}

const typeOptions = [
  { label: "自定义", value: "自定义" },
  { label: "GM命令", value: "GM命令" },
  { label: "脚本", value: "脚本" },
  { label: "配置", value: "配置" },
  { label: "文档", value: "文档" }
];

export function CustomCommandModal({ open, command, onCancel, onSubmit, loading }: CustomCommandModalProps) {
  const [form] = Form.useForm<FormValues>();

  useEffect(() => {
    if (!open) {
      form.resetFields();
      return;
    }

    form.setFieldsValue({
      name: command?.name ?? "",
      type: command?.type ?? "自定义",
      syntax: command?.syntax ?? "",
      description: command?.description ?? "",
      parameters: command?.parameters?.length ? command.parameters : [],
      returnValue: command?.returnValue ?? "",
      exampleCode: command?.exampleCode ?? "",
      notes: command?.notes ?? ""
    });
  }, [command, form, open]);

  return (
    <Modal
      open={open}
      title={command ? "编辑自定义指令" : "新增自定义指令"}
      width={920}
      okText="保存"
      cancelText="取消"
      destroyOnHidden
      confirmLoading={loading}
      onCancel={onCancel}
      onOk={async () => {
        const values = await form.validateFields();
        await onSubmit({
          id: command?.id,
          name: values.name,
          type: values.type,
          syntax: values.syntax,
          description: values.description,
          parameters: values.parameters ?? [],
          returnValue: values.returnValue,
          exampleCode: values.exampleCode,
          notes: values.notes
        });
      }}
    >
      <Form form={form} layout="vertical">
        <div className="custom-form-grid">
          <Form.Item name="name" label="指令名" rules={[{ required: true, message: "请输入指令名" }]}>
            <Input placeholder="例如：CHECKGAMEGOLD_PLUS" />
          </Form.Item>
          <Form.Item name="type" label="类型" initialValue="自定义">
            <Select options={typeOptions} />
          </Form.Item>
        </div>

        <Form.Item name="syntax" label="语法格式">
          <Input placeholder="例如：CHECKGAMEGOLD_PLUS <角色名> <数量>" />
        </Form.Item>

        <Form.Item
          name="description"
          label="功能描述"
          rules={[{ required: true, message: "请输入功能描述" }]}
        >
          <Input.TextArea rows={4} placeholder="说明这条自定义指令的用途、输入、限制条件" />
        </Form.Item>

        <Form.List name="parameters">
          {(fields, { add, remove }) => (
            <div className="parameter-list">
              <div className="parameter-header">
                <span>参数说明</span>
                <Button type="dashed" onClick={() => add({ name: "", type: "", description: "" })}>
                  添加参数
                </Button>
              </div>
              {fields.map((field) => (
                <Space key={field.key} align="start" className="parameter-row">
                  <Form.Item name={[field.name, "name"]} rules={[{ required: true, message: "参数名必填" }]}>
                    <Input placeholder="参数名" />
                  </Form.Item>
                  <Form.Item name={[field.name, "type"]}>
                    <Input placeholder="类型" />
                  </Form.Item>
                  <Form.Item name={[field.name, "description"]} rules={[{ required: true, message: "说明必填" }]}>
                    <Input placeholder="用途说明" style={{ width: 360 }} />
                  </Form.Item>
                  <Button danger onClick={() => remove(field.name)}>
                    删除
                  </Button>
                </Space>
              ))}
            </div>
          )}
        </Form.List>

        <div className="custom-form-grid custom-form-grid--equal">
          <Form.Item name="returnValue" label="返回值">
            <Input placeholder="可选" />
          </Form.Item>
          <Form.Item name="notes" label="注意事项">
            <Input placeholder="例如：仅限 2025.12.18.5 之后的引擎版本" />
          </Form.Item>
        </div>

        <Form.Item name="exampleCode" label="示例代码">
          <Input.TextArea rows={8} placeholder="#IF\n#ACT\nCHECKGAMEGOLD_PLUS 用户名 100" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
