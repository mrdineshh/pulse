-- An employee can ask for a task to be converted into a customer call (alongside archive / delete requests).
ALTER TYPE "TaskActionType" ADD VALUE 'convert_to_call';
