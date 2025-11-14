import OpenAI from 'openai';
import type { KiwiConfig } from '../types/config';
import type {
  ResponseCreateParamsNonStreaming,
  ResponseInputMessageContentList,
  ResponseOutputMessage,
  ResponseOutputText
} from 'openai/resources/responses/responses';
import type { PostItem, PostParseResult } from '../types/post';

function buildVisionInputs(post: PostItem, enableVision: boolean): ResponseInputMessageContentList {
  const prompt = `
你是一名擅长地点识别的数据分析助手，请从下面的小红书帖子中提取“可能的地点名称”。不要推测地理坐标或详细地址，只输出地点的名称以及可选的描述信息。

要求：
1. 输出必须是合法的 JSON 字符串，格式为 {"places": [...]}。
2. places 数组中的每个元素包含：
   - "name": 地点名称，字符串，必填，保持原文或常见称呼。
   - "confidence": 0~1 的数字，表示你认为该地点为真实 POI 的置信度，必填。
   - "evidence": 支撑该地点的原文片段，字符串，可选。
   - "description": 用 1~2 句中文总结该地点与帖子内容的关系或推荐理由，字符串，可选，若无法描述请留空。
   - "context": 帮助地图搜索的关键词数组，最多 2-3 个简短关键词（如所属区域/别称），字符串数组，可选。
3. 若无法识别任何地点，请返回 {"places": []}。
4. 不要补充坐标、地址或其他无法确认的信息。

帖子标题: ${post.meta.title}
作者: ${post.meta.author ?? '未知'}
标签: ${post.meta.tags.join(', ')}
正文:
${post.content.text ?? ''}
`.trim();

  const inputs: ResponseInputMessageContentList = [
    {
      type: 'input_text',
      text: prompt
    }
  ];

  if (enableVision) {
    for (const image of post.content.images) {
      if (image.remoteUrl) {
        inputs.push({
          type: 'input_image',
          image_url: image.remoteUrl,
          detail: 'auto'
        });
      }
    }
  }

  return inputs;
}

function sanitizeJsonString(raw: string): string {
  let text = raw.trim();

  if (text.startsWith('```')) {
    const fenceMatch = text.match(/^```[a-zA-Z]*\s*([\s\S]*?)\s*```$/);
    if (fenceMatch?.[1]) {
      text = fenceMatch[1].trim();
    }
  }

  if (text.startsWith('`') && text.endsWith('`')) {
    text = text.slice(1, -1).trim();
  }

  return text;
}

function isVisionDownloadError(error: unknown): boolean {
  if (!error) {
    return false;
  }

  const message =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === 'string'
      ? error
      : JSON.stringify(error);

  return (
    message.includes('"param": "url"') ||
    message.includes('"code": "invalid_value"') ||
    message.includes('Error while downloading') ||
    message.includes('invalid_request_error') ||
    message.includes('BadRequestError')
  );
}

export class LLMClient {
  private client: OpenAI | null = null;
  private clientSignature: { apiKey: string; baseUrl: string } | null = null;

  constructor(private readonly config: KiwiConfig) {}

  private ensureClient(): OpenAI {
    const { llm } = this.config;
    if (!llm.apiKey) {
      throw new Error('尚未配置 LLM API Key');
    }
    const signature = { apiKey: llm.apiKey, baseUrl: llm.baseUrl };
    const shouldRecreate =
      !this.client ||
      !this.clientSignature ||
      this.clientSignature.apiKey !== signature.apiKey ||
      this.clientSignature.baseUrl !== signature.baseUrl;

    if (shouldRecreate) {
      this.client = new OpenAI({
        apiKey: llm.apiKey,
        baseURL: llm.baseUrl,
        timeout: llm.timeoutMs,
        maxRetries: 0,
        dangerouslyAllowBrowser: true
      });
      this.clientSignature = signature;
    }
    if (!this.client) {
      throw new Error('未能创建 LLM 客户端');
    }
    return this.client;
  }

  async parsePosts(posts: PostItem[]): Promise<PostParseResult[]> {
    const results: PostParseResult[] = [];
    for (const post of posts) {
      try {
        const result = await this.parseSinglePost(post);
        results.push(result);
      } catch (error) {
        results.push({
          postId: post.id,
          places: [],
          candidates: [],
          error: error instanceof Error ? error.message : String(error)
        });
      }
    }
    return results;
  }

  private async parseSinglePost(post: PostItem): Promise<PostParseResult> {
    const { llm } = this.config;
    const client = this.ensureClient();

    try {
      return await this.runExtraction(client, post, llm.enableVision);
    } catch (error) {
      if (llm.enableVision && isVisionDownloadError(error)) {
        console.warn('LLM 请求因图像下载失败，回退到纯文本模式。', error);
        return await this.runExtraction(client, post, false);
      }
      throw error;
    }
  }

  private async runExtraction(
    client: OpenAI,
    post: PostItem,
    enableVision: boolean
  ): Promise<PostParseResult> {
    const { llm } = this.config;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), llm.timeoutMs * 2);

    try {
      const payload = {
        model: llm.model,
        temperature: llm.temperature,
        top_p: llm.topP,
        input: [
          {
            role: 'user',
            content: buildVisionInputs(post, enableVision)
          }
        ]
      };

      const response = await client.responses.create(
        payload as unknown as ResponseCreateParamsNonStreaming,
        { signal: controller.signal }
      );

      const outputMessage = response.output?.find(
        (item): item is ResponseOutputMessage => item.type === 'message'
      );
      const jsonPart = outputMessage?.content.find(
        (item): item is ResponseOutputText => item.type === 'output_text'
      );
      if (!jsonPart || !jsonPart.text) {
        throw new Error('LLM 返回格式不正确');
      }

      const sanitized = sanitizeJsonString(jsonPart.text);
      const parsed = JSON.parse(sanitized) as {
        places: Array<{
          name: string;
          confidence?: number;
          evidence?: string;
          description?: string;
          context?: string[];
        }>;
      };

      const places = (parsed.places ?? [])
        .filter((place) => typeof place.name === 'string' && place.name.trim().length > 0)
        .map((place, index) => {
          const description = place.description?.trim();
          const evidence = place.evidence?.trim();
          const context = Array.isArray(place.context)
            ? place.context
                .map((item) => item?.trim())
                .filter((item): item is string => !!item && item.length > 0)
                .slice(0, 3)
            : undefined;
          return {
            id: `${post.id}-${index}`,
            name: place.name.trim(),
            confidence: place.confidence ?? 0.5,
            source: 'ai' as const,
            note: evidence,
            description: description ?? evidence,
            type: 'poi' as const,
            context
          };
        });

      return {
        postId: post.id,
        places,
        candidates: places
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}


