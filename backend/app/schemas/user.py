from typing import Literal
from pydantic import BaseModel, Field, ConfigDict, field_validator


class Username(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str = Field(min_length=1, max_length=255)

    @field_validator("username")
    @classmethod
    def normalize(cls, value: str):
        value = value.strip().lower()
        if not value:
            raise ValueError("Enter a username")
        return value


class UserLogin(Username):
    role: Literal["patient", "doctor"]
    password: str


class UserCreate(UserLogin):
    username: str = Field(pattern=r"^[a-zA-Z0-9_.-]{1,64}$")
    password: str = Field(min_length=8, max_length=256)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class UserResponse(BaseModel):
    id: str
    username: str
    role: str
    model_config = ConfigDict(from_attributes=True)


class DirectoryUser(UserResponse):
    is_active: bool
